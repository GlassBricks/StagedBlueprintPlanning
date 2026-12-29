import { LocalisedString, LuaEntity, MapPosition, TileWrite } from "factorio:runtime"
import { Prototypes } from "../constants"
import { UnstagedEntityProps } from "../entity/Entity"
import { MutableProjectContent } from "../entity/ProjectContent"
import {
  isWorldEntityProjectEntity,
  MovableProjectEntity,
  ProjectEntity,
  StageNumber,
  UndergroundBeltProjectEntity,
} from "../entity/ProjectEntity"
import {
  elevatedRailTypes,
  isPreviewEntity,
  movableTypes,
  OnPrototypeInfoLoaded,
  PrototypeInfo,
  tranSignalTypes as trainSignalTypes,
} from "../entity/prototype-info"
import { registerEntity } from "../entity/registration"
import { createEntity, createPreviewEntity, forceFlipUnderground, updateEntity } from "../entity/save-load"
import { updateWireConnectionsAtStage } from "../entity/wires"
import { deepCompare, Mutable, PRecord, RegisterClass } from "../lib"
import { Position } from "../lib/geometry"
import { LoopTask, submitTask } from "../lib/task"
import { L_GuiTasks } from "../locale"
import { ProjectTile } from "../tiles/ProjectTile"
import { withTileEventsDisabled } from "../tiles/tile-events"
import { EntityHighlights, HasErrorAt, HighlightTypes, SurfaceProvider } from "./EntityHighlights"
import { EntityStorage } from "./EntityStorage"
import { ProjectSettings } from "./ProjectSettings"
import type { PendingUpdate, StageMark, WorldUpdater } from "./ProjectTransactions"

export interface WorldEntityLookup {
  getWorldOrPreviewEntity(entity: ProjectEntity, stage: StageNumber): LuaEntity | nil
  getWorldEntity(entity: ProjectEntity, stage: StageNumber): LuaEntity | nil
  hasErrorAt(entity: ProjectEntity, stage: StageNumber): boolean
}

export interface WorldPresenter extends WorldEntityLookup {
  replaceWorldOrPreviewEntity(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity | nil): void

  rebuildStage(stage: StageNumber): void
  rebuildAllStages(): void
  rebuildEntity(entity: ProjectEntity, stage: StageNumber): void
  refreshEntity(entity: ProjectEntity, stage: StageNumber): void
  refreshAllEntities(entity: ProjectEntity): void

  updateTiles(position: Position, fromStage: StageNumber): TileCollision | nil

  disableAllEntitiesInStage(stage: StageNumber): void
  enableAllEntitiesInStage(stage: StageNumber): void
}

export interface TileCollision {
  stage: StageNumber
  actualValue: string
}

export interface WorldEntityTypes extends HighlightTypes {
  worldOrPreviewEntity: LuaEntity
}

let nameToType: PrototypeInfo["nameToType"]
OnPrototypeInfoLoaded.addListener((info) => {
  nameToType = info.nameToType
})

// todo: remove hack
let worldUpdatesBlocked = false

export function _isWorldUpdatesBlocked(): boolean {
  return worldUpdatesBlocked
}

export function _setWorldUpdatesBlocked(value: boolean): void {
  worldUpdatesBlocked = value
}

@RegisterClass("RebuildAllStagesTask")
class RebuildAllStagesTask extends LoopTask {
  constructor(
    private settings: ProjectSettings,
    private worldPresentation: WorldPresentation,
  ) {
    super(settings.stageCount())
  }
  override getTitle(): LocalisedString {
    return [L_GuiTasks.RebuildAllStages]
  }
  protected override doStep(i: number): void {
    this.worldPresentation.rebuildStage(i + 1)
  }
  protected getTitleForStep(step: number): LocalisedString {
    return [L_GuiTasks.RebuildingStage, this.settings.getStageName(step + 1)]
  }
}

const deconstructibleTiles = Object.keys(
  prototypes.get_tile_filtered([
    {
      filter: "item-to-place",
    },
  ]),
)

@RegisterClass("WorldPresentation")
export class WorldPresentation implements WorldEntityLookup, WorldPresenter, HasErrorAt, WorldUpdater {
  readonly entityStorage = new EntityStorage<WorldEntityTypes>()
  private highlights: EntityHighlights

  constructor(
    private readonly settings: ProjectSettings,
    private readonly surfaces: SurfaceProvider,
    private readonly content: MutableProjectContent,
  ) {
    this.highlights = new EntityHighlights(surfaces, settings, this, this.entityStorage)
  }

  // === WorldUpdater ===

  adopt(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity): boolean {
    const isNew = this.getWorldOrPreviewEntity(entity, stage) != luaEntity
    this.replaceWorldOrPreviewEntity(entity, stage, luaEntity)
    return isNew
  }

  /**
   * Finishes each step for all entities before the next, as entities can be in each other's way, and wires and errors
   * depend on other entities.
   *
   * Each step checks which entities are in the content, as updating the world can raise events that delete some.
   */
  onFlush(updates: ReadonlyLuaMap<ProjectEntity, PendingUpdate>): void {
    const { content } = this

    const affectedPairs = new LuaSet<ProjectEntity>()
    for (const [entity, update] of updates) {
      if (!content.hasEntity(entity)) {
        this.deleteWorldEntities(entity, affectedPairs)
      } else if (!worldUpdatesBlocked) {
        this.destroyOutdatedStages(entity, update)
      }
    }

    if (!worldUpdatesBlocked) {
      for (const [entity, update] of updates) {
        if (content.hasEntity(entity)) this.updateChangedStages(entity, update)
      }
      for (const [entity, update] of updates) {
        if (content.hasEntity(entity)) this.updateChangedWires(entity, update)
      }
    }

    for (const [entity, { added, wiresChanged }] of updates) {
      if (content.hasEntity(entity) && (!worldUpdatesBlocked || added || wiresChanged)) {
        this.highlights.updateAllHighlights(entity)
      }
    }
    this.updateHighlightsOfPairs(affectedPairs)
  }

  onStageDiscarded(
    stageNumber: StageNumber,
    deleted: ProjectEntity[],
    updated: ProjectEntity[],
    updatedTiles: MapPosition[],
  ): void {
    const affectedPairs = new LuaSet<ProjectEntity>()
    for (const entity of deleted) {
      this.deleteWorldEntities(entity, affectedPairs)
    }
    for (const entity of updated) {
      this.updateWorldEntities(entity, stageNumber)
    }
    this.updateHighlightsOfPairs(affectedPairs)
    for (const tilePosition of updatedTiles) {
      this.updateTilesInRange(tilePosition, stageNumber, nil)
    }
  }

  // === WorldEntityLookup ===

  getWorldOrPreviewEntity(entity: ProjectEntity, stage: StageNumber): LuaEntity | nil {
    return this.entityStorage.get(entity, "worldOrPreviewEntity", stage)
  }

  getWorldEntity(entity: ProjectEntity, stage: StageNumber): LuaEntity | nil {
    const luaEntity = this.getWorldOrPreviewEntity(entity, stage)
    if (luaEntity && !isPreviewEntity(luaEntity)) return luaEntity
    return nil
  }

  hasErrorAt(entity: ProjectEntity, stage: StageNumber): boolean {
    if (!entity.isInStage(stage)) return false
    const worldEntity = this.getWorldEntity(entity, stage)
    if (worldEntity == nil) return true
    if (worldEntity.type == "underground-belt") {
      const expectedType = (entity as UndergroundBeltProjectEntity).firstValue.type
      return worldEntity.belt_to_ground_type != expectedType
    }
    return false
  }

  // === WorldPresenter ===

  replaceWorldOrPreviewEntity(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity | nil): void {
    this.entityStorage.set(entity, "worldOrPreviewEntity", stage, luaEntity)
    if (luaEntity && movableTypes.has(luaEntity.type)) {
      registerEntity(luaEntity, entity)
    }
  }

  private destroyWorldOrPreviewEntity(entity: ProjectEntity, stage: StageNumber): void {
    this.entityStorage.delete(entity, "worldOrPreviewEntity", stage)
  }

  private destroyAllWorldOrPreviewEntities(entity: ProjectEntity): void {
    this.entityStorage.deleteAllOfType(entity, "worldOrPreviewEntity")
  }

  onStageInserted(stageNumber: StageNumber): void {
    for (const entity of this.content.allEntities()) {
      this.entityStorage.shiftStageKeysUp(entity, stageNumber)
    }
  }

  onStageDeleted(stageNumber: StageNumber): void {
    for (const entity of this.content.allEntities()) {
      this.entityStorage.shiftStageKeysDown(entity, stageNumber)
    }
  }

  rebuildStage(stage: StageNumber): void {
    const surface = this.surfaces.getSurface(stage)
    if (!surface) return
    for (const entity of surface.find_entities()) {
      if (isWorldEntityProjectEntity(entity)) {
        script.raise_script_destroy({ entity })
        entity.destroy()
      }
    }

    for (const tile of surface.find_tiles_filtered({
      name: deconstructibleTiles,
    })) {
      this.updateTilesInRange(tile.position, stage, stage)
    }

    for (const [x, row] of pairs<PRecord<number, PRecord<number, ProjectTile>>>(this.content.tiles)) {
      for (const [y] of pairs(row)) {
        const position = { x, y }
        this.updateTilesInRange(position, stage, stage)
      }
    }

    for (const entity of surface.find_entities_filtered({
      type: ["simple-entity-with-owner", "rail-remnants"],
    })) {
      if (entity.name.startsWith(Prototypes.PreviewEntityPrefix)) entity.destroy()
    }
    const elevatedRails: ProjectEntity[] = []
    const finalEntities: MovableProjectEntity[] = []

    for (const entity of this.content.allEntities()) {
      const type = nameToType.get(entity.firstValue.name) ?? ""
      if (type in elevatedRailTypes) {
        elevatedRails.push(entity)
      } else if (type in movableTypes || type in trainSignalTypes) {
        finalEntities.push(entity)
      } else {
        this.refreshWorldEntityAtStage(entity, stage)
      }
    }
    for (const entity of elevatedRails) {
      this.refreshWorldEntityAtStage(entity, stage)
    }
    for (const entity of finalEntities) {
      this.refreshWorldEntityAtStage(entity, stage)
    }
  }

  rebuildAllStages(): void {
    submitTask(new RebuildAllStagesTask(this.settings, this))
  }

  rebuildEntity(entity: ProjectEntity, stage: StageNumber): void {
    this.destroyWorldOrPreviewEntity(entity, stage)
    this.refreshWorldEntityAtStage(entity, stage)
  }

  refreshEntity(entity: ProjectEntity, stage: StageNumber): void {
    this.refreshWorldEntityAtStage(entity, stage)
  }

  refreshAllEntities(entity: ProjectEntity): void {
    this.updateWorldEntities(entity, 1)
  }

  updateTiles(position: Position, fromStage: StageNumber): TileCollision | nil {
    return this.updateTilesInRange(position, fromStage, nil)
  }

  disableAllEntitiesInStage(stage: StageNumber): void {
    const surface = this.surfaces.getSurface(stage)
    if (!surface) return
    const arr = surface.find_entities()
    for (const i of $range(1, arr.length)) {
      arr[i - 1].disabled_by_script = true
    }
  }

  enableAllEntitiesInStage(stage: StageNumber): void {
    const surface = this.surfaces.getSurface(stage)
    if (!surface) return
    const arr = surface.find_entities()
    for (const i of $range(1, arr.length)) {
      arr[i - 1].disabled_by_script = false
    }
  }

  // === General update methods ===

  updateWorldEntities(entity: ProjectEntity, startStage: StageNumber, updateHighlights: boolean = true): void {
    if (worldUpdatesBlocked) return
    const lastStage = entity.lastStageWith(this.settings)
    if (lastStage < startStage) return
    this.updateWorldEntitiesInRange(entity, startStage, lastStage)
    this.updateWires(entity, startStage)
    if (updateHighlights) this.highlights.updateAllHighlights(entity)
  }

  updateAllHighlights(entity: ProjectEntity): void {
    if (worldUpdatesBlocked) return
    this.highlights.updateAllHighlights(entity)
  }

  updateTilesInRange(position: Position, fromStage: StageNumber, endStage: StageNumber | nil): TileCollision | nil {
    const resolvedEndStage = endStage ?? this.settings.stageCount()
    const tile = this.content.tiles.get(position.x, position.y)

    const tileWrite: Mutable<TileWrite> = { position, name: "" }
    const tileWriteArr = [tileWrite]

    let collision: TileCollision | nil = nil

    withTileEventsDisabled(() => {
      for (let stage = fromStage; stage <= resolvedEndStage; stage++) {
        const value = tile?.getTileAtStage(stage)
        const surface = this.surfaces.getSurface(stage)!
        if (value != nil) {
          tileWrite.name = value
        } else {
          const defaultTile: string = this.settings.isSpacePlatform()
            ? "empty-space"
            : (surface.get_hidden_tile(position) ?? ((position.x + position.y) % 2 == 0 ? "lab-dark-1" : "lab-dark-2"))
          tileWrite.name = defaultTile
        }
        surface.set_tiles(tileWriteArr, true, "abort_on_collision", true, false)

        const actualTile = surface.get_tile(position.x, position.y)
        const actualValue = actualTile?.name
        if (actualValue != tileWrite.name) {
          if (stage == fromStage) {
            surface.set_tiles(tileWriteArr, true, false, true, false)
          } else {
            collision = { stage, actualValue }
            return
          }
        }

        surface.find_entity("tile-ghost", { x: position.x + 0.5, y: position.y + 0.5 })?.destroy()
      }
    })

    return collision
  }

  // === Private helpers ===

  private destroyOutdatedStages(entity: ProjectEntity, { lastStageChanged, oldLastStage, marks }: PendingUpdate): void {
    if (lastStageChanged) this.destroyStagesPastLast(entity, oldLastStage)
    if (!marks) return
    for (const [stage, mark] of marks) {
      const isOutdated = mark == "rebuild" || (mark == "missing" && this.getWorldEntity(entity, stage))
      if (isOutdated) this.destroyWorldOrPreviewEntity(entity, stage)
    }
  }

  private destroyStagesPastLast(entity: ProjectEntity, oldLastStage: StageNumber | nil): void {
    const { lastStage } = entity
    if (lastStage == nil) return
    for (const stage of $range(lastStage + 1, oldLastStage ?? this.settings.stageCount())) {
      this.destroyWorldOrPreviewEntity(entity, stage)
    }
  }

  private updateChangedStages(entity: ProjectEntity, update: PendingUpdate): void {
    const startStage = update.added ? 1 : getFirstOutdatedStage(update)
    const lastStage = entity.lastStageWith(this.settings)
    const { marks } = update
    if (startStage && startStage <= lastStage) this.updateWorldEntitiesInRange(entity, startStage, lastStage, marks)

    if (!marks) return
    for (const [stage] of marks) {
      const isUpdated = startStage != nil && startStage <= stage && stage <= lastStage
      if (isUpdated) continue
      if (entity.isUndergroundBelt()) this.forceUndergroundType(entity, stage)
      this.updateStage(entity, stage, marks)
    }
  }

  /** An ordinary update leaves a belt of the wrong type if its neighbour in the world is right. */
  private forceUndergroundType(entity: UndergroundBeltProjectEntity, stage: StageNumber): void {
    const worldEntity = this.getWorldEntity(entity, stage)
    if (!worldEntity || worldEntity.belt_to_ground_type == entity.firstValue.type) return
    const worldNeighbor = worldEntity.underground_belt_neighbour
    forceFlipUnderground(worldEntity)
    const neighbor = worldNeighbor && this.content.findCompatibleWithLuaEntity(worldNeighbor, nil, stage)
    if (neighbor) this.highlights.updateAllHighlights(neighbor)
  }

  /** Keeps the wires that Factorio connected by itself to an added entity, as the action saves them afterwards. */
  private updateChangedWires(entity: ProjectEntity, update: PendingUpdate): void {
    if (update.wiresChanged) return this.updateWires(entity, entity.firstStage)
    if (update.added) return

    const startStage = getFirstOutdatedStage(update)
    if (startStage) this.updateWires(entity, startStage)

    if (!update.marks) return
    for (const [stage] of update.marks) {
      if (!startStage || stage < startStage) updateWireConnectionsAtStage(this.content, entity, stage, this)
    }
  }

  private makePreviewEntity(
    stage: StageNumber,
    entity: ProjectEntity,
    direction: defines.direction,
    previewName: string,
  ): void {
    const existing = this.getWorldOrPreviewEntity(entity, stage)
    if (existing && existing.name == previewName) {
      existing.direction = direction
    } else {
      const previewEntity = createPreviewEntity(
        this.surfaces.getSurface(stage)!,
        entity.position,
        direction,
        previewName,
      )
      this.replaceWorldOrPreviewEntity(entity, stage, previewEntity)
    }
  }

  private static setEntityUpdateable(entity: LuaEntity, updateable: boolean) {
    entity.minable_flag = updateable
    entity.rotatable = updateable
    entity.destructible = false
  }

  /** Makes a preview where the entity is marked as missing. */
  private updateWorldEntitiesInRange(
    entity: ProjectEntity,
    startStage: StageNumber,
    endStage: StageNumber,
    marks?: ReadonlyLuaMap<StageNumber, StageMark>,
  ): boolean {
    assert(startStage >= 1)
    const { firstStage, lastStage, direction } = entity
    const previewDirection = entity.getPreviewDirection()

    if (startStage == firstStage) startStage = 1
    if (lastStage && lastStage > endStage) endStage = lastStage

    let lastEntityName: string | nil = nil
    let lastPreviewName: string

    let hasOrResolvedError = false

    let updatedNeighbors: LuaSet<ProjectEntity> | nil

    let lastUnstagedValue: UnstagedEntityProps | nil = nil
    let changedSinceLastBuilt = false
    for (const [stage, value, diffChanged] of entity.iterateValues(startStage, endStage)) {
      const surface = this.surfaces.getSurface(stage)!
      let existing = this.getWorldOrPreviewEntity(entity, stage)
      if (existing && (existing.position.x != entity.position.x || existing.position.y != entity.position.y)) {
        if (!movableTypes.has(existing.type)) {
          this.destroyWorldOrPreviewEntity(entity, stage)
          existing = nil
        }
      }
      const wasPreviewEntity = existing && isPreviewEntity(existing)
      const existingNormalEntity = !wasPreviewEntity && existing

      const unstagedValue = entity.getUnstagedValue(stage)
      changedSinceLastBuilt ||= diffChanged || !deepCompare(lastUnstagedValue, unstagedValue)
      lastUnstagedValue = unstagedValue

      if (value != nil && marks?.get(stage) != "missing") {
        let luaEntity: LuaEntity | nil
        if (existingNormalEntity) {
          let updatedNeighbor: ProjectEntity | nil
          ;[luaEntity, updatedNeighbor] = updateEntity(
            existingNormalEntity,
            value,
            unstagedValue,
            direction,
            changedSinceLastBuilt,
          )
          if (updatedNeighbor) {
            updatedNeighbors ??= new LuaSet()
            updatedNeighbors.add(updatedNeighbor)
          }
        } else {
          luaEntity = createEntity(surface, entity.position, direction, value, unstagedValue, changedSinceLastBuilt)
        }
        changedSinceLastBuilt = false

        if (luaEntity) {
          WorldPresentation.setEntityUpdateable(luaEntity, stage == firstStage)
          this.replaceWorldOrPreviewEntity(entity, stage, luaEntity)
          if (wasPreviewEntity) hasOrResolvedError = true

          continue
        }

        hasOrResolvedError = true
      }

      const entityName = (value ?? entity.firstValue).name
      if (entityName != lastEntityName) {
        lastEntityName = entityName
        lastPreviewName = Prototypes.PreviewEntityPrefix + entityName
      }
      this.makePreviewEntity(stage, entity, previewDirection, lastPreviewName!)
    }

    if (updatedNeighbors) {
      for (const neighbor of updatedNeighbors) {
        this.highlights.updateAllHighlights(neighbor)
      }
    }

    return hasOrResolvedError
  }

  private updateWires(entity: ProjectEntity, startStage: StageNumber): void {
    const lastStage = entity.lastStageWith(this.settings)
    for (const stage of $range(startStage, lastStage)) {
      updateWireConnectionsAtStage(this.content, entity, stage, this)
    }
  }

  private refreshWorldEntityAtStage(entity: ProjectEntity, stage: StageNumber): void {
    this.updateStage(entity, stage)
    if (!entity.isInStage(stage)) return
    updateWireConnectionsAtStage(this.content, entity, stage, this)
    this.highlights.updateAllHighlights(entity)
  }

  /** Does not update wires or highlights. */
  private updateStage(entity: ProjectEntity, stage: StageNumber, marks?: ReadonlyLuaMap<StageNumber, StageMark>): void {
    if (entity.isPastLastStage(stage)) {
      this.destroyWorldOrPreviewEntity(entity, stage)
    } else if (entity.isInStage(stage) && marks?.get(stage) != "missing") {
      this.updateWorldEntitiesInRange(entity, stage, stage, marks)
    } else {
      this.makePreviewEntity(
        stage,
        entity,
        entity.getPreviewDirection(),
        Prototypes.PreviewEntityPrefix + entity.getPropAtStage(stage, "name")[0],
      )
    }
  }

  private addUndergroundPairs(entity: ProjectEntity, pairs: LuaSet<ProjectEntity>): void {
    for (const stage of $range(entity.firstStage, entity.lastStageWith(this.settings))) {
      const worldEntity = this.getWorldEntity(entity, stage)
      if (!worldEntity) continue
      const pair = worldEntity.underground_belt_neighbour
      if (!pair) continue
      const pairProjectEntity = this.content.findCompatibleWithLuaEntity(pair, nil, stage)
      if (pairProjectEntity) pairs.add(pairProjectEntity)
    }
  }

  /** Adds to `affectedPairs` the underground belts whose highlights need an update afterwards. */
  private deleteWorldEntities(entity: ProjectEntity, affectedPairs: LuaSet<ProjectEntity>): void {
    if (entity.isUndergroundBelt()) this.addUndergroundPairs(entity, affectedPairs)
    this.destroyAllWorldOrPreviewEntities(entity)
    this.highlights.deleteAllHighlights(entity)
  }

  private updateHighlightsOfPairs(pairs: ReadonlyLuaSet<ProjectEntity>): void {
    for (const pair of pairs) {
      if (this.content.hasEntity(pair)) this.highlights.updateAllHighlights(pair)
    }
  }
}

/** Nil if no stage of the entity is out of date. The stage can be past its last stage. */
function getFirstOutdatedStage({ minChangedStage, oldLastStage }: PendingUpdate): StageNumber | nil {
  const firstNewStage = oldLastStage && oldLastStage + 1
  if (!minChangedStage || !firstNewStage) return minChangedStage ?? firstNewStage
  return math.min(minChangedStage, firstNewStage)
}
