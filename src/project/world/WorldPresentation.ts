import { LuaEntity } from "factorio:runtime"
import { Prototypes } from "../../constants"
import { UnstagedEntityProps } from "../../entity/Entity"
import {
  elevatedRailTypes,
  isPreviewEntity,
  movableTypes,
  OnPrototypeInfoLoaded,
  PrototypeInfo,
  tranSignalTypes as trainSignalTypes,
  trainTypes,
} from "../../entity/prototype-info"
import { registerEntity } from "../../entity/registration"
import { createEntity, createPreviewEntity, updateEntity } from "../../entity/save-load"
import { deepCompare, PRecord } from "../../lib"
import { ContentWriteBack } from "../content/ContentWriteBack"
import { ProjectContent } from "../content/ProjectContent"
import {
  isWorldEntityProjectEntity,
  ProjectEntity,
  StageNumber,
  UndergroundBeltProjectEntity,
} from "../content/ProjectEntity"
import { ProjectTile } from "../content/ProjectTile"
import { ProjectWireConnection } from "../content/wire-connection"
import { WorldEntityLookup } from "../content/WorldEntityLookup"
import { ProjectSettings } from "../ProjectSettings"
import { getFirstOutdatedStage } from "./changed-stages"
import { EntityHighlights } from "./EntityHighlights"
import { EntityStorage } from "./EntityStorage"
import { destroyRailIfOccupied } from "./occupied-rails"
import {
  findBridges,
  findNeighborsOfRemovedPoles,
  findNeighborsWithUnsavedBridges,
  findStagesToRemovePoleFrom,
  isPole,
} from "./pole-bridges"
import { SurfaceProvider } from "./ProjectSurfaces"
import { type PendingChanges, type PendingUpdate, StageMark, type WorldUpdater } from "./ProjectTransactions"
import {
  findUndergroundsInLine,
  flipWrongUndergrounds,
  forceUndergroundType,
  type UndergroundStages,
} from "./underground-belts"
import { findUnsavedWires, updateWireConnectionsAtStage } from "./wires"
import { WorldEntityTypes } from "./world-entity-types"
import { WorldTiles } from "./WorldTiles"

let nameToType: PrototypeInfo["nameToType"]
OnPrototypeInfoLoaded.addListener((info) => {
  ;({ nameToType } = info)
})

const deconstructibleTiles = Object.keys(
  prototypes.get_tile_filtered([
    {
      filter: "item-to-place",
    },
  ]),
)

export class WorldPresentation implements WorldEntityLookup, WorldUpdater {
  private readonly highlights: EntityHighlights
  private readonly tiles: WorldTiles

  constructor(
    private readonly settings: ProjectSettings,
    private readonly surfaces: SurfaceProvider,
    private readonly content: ProjectContent,
    readonly entityStorage: EntityStorage<WorldEntityTypes>,
  ) {
    this.highlights = new EntityHighlights(surfaces, settings, this, this.entityStorage)
    this.tiles = new WorldTiles(content, settings, surfaces)
  }

  // === WorldUpdater ===

  adopt(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity): boolean {
    const isNew = this.getWorldOrPreviewEntity(entity, stage) != luaEntity
    this.replaceWorldOrPreviewEntity(entity, stage, luaEntity)
    return isNew
  }

  /**
   * Finishes each step for all entities before the next, as entities can be in each other's way, and wires, errors and
   * underground belts depend on other entities.
   *
   * Each step checks which entities are in the content, as updating the world can raise events that delete some.
   */
  onFlush({ entities: updates, tiles }: PendingChanges, writeBack: ContentWriteBack): void {
    const { content } = this

    for (const [entity] of updates) {
      if (!content.hasEntity(entity)) this.deleteWorldEntities(entity)
    }
    // Before poles are rebuilt, whose bridges must not be saved.
    const bridges = this.removePolesAndFindBridges(updates)
    for (const [entity, update] of updates) {
      if (content.hasEntity(entity)) this.destroyOutdatedStages(entity, update)
    }
    // After entities that could block them are gone, and before others are built on them.
    this.tiles.update(tiles, writeBack)

    const inContent: ProjectEntity[] = []
    for (const [entity] of updates) {
      if (content.hasEntity(entity)) inContent.push(entity)
    }
    for (const entity of inBuildOrder(inContent)) {
      if (content.hasEntity(entity)) this.updateChangedStages(entity, updates.get(entity)!)
    }
    const undergrounds = findUndergroundsInLine(content, updates, this.settings.stageCount())
    flipWrongUndergrounds(content, undergrounds, this)
    writeBack.adoptWires([...bridges, ...this.findWiresToAdopt(updates)])
    for (const [entity, update] of updates) {
      if (content.hasEntity(entity)) this.updateChangedWires(entity, update)
    }
    this.updateBridgeCables(bridges)
    this.removeUnsavedBridges(updates)

    for (const [entity, { lastStageChanged }] of updates) {
      if (!content.hasEntity(entity)) continue
      if (lastStageChanged) this.highlights.redrawAllHighlights(entity)
      else this.highlights.updateAllHighlights(entity)
    }
    this.updateOutdatedErrorHighlights(undergrounds)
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

  // === World entities ===

  private replaceWorldOrPreviewEntity(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity | nil): void {
    if (this.getWorldOrPreviewEntity(entity, stage) != luaEntity) this.destroyIfOccupiedRail(entity, stage)
    this.entityStorage.set(entity, "worldOrPreviewEntity", stage, luaEntity)
    if (luaEntity && movableTypes.has(luaEntity.type)) {
      registerEntity(luaEntity, entity)
    }
  }

  private destroyWorldOrPreviewEntity(entity: ProjectEntity, stage: StageNumber): void {
    this.destroyIfOccupiedRail(entity, stage)
    this.entityStorage.delete(entity, "worldOrPreviewEntity", stage)
  }

  private destroyAllWorldOrPreviewEntities(entity: ProjectEntity): void {
    for (const [stage] of this.entityStorage.iterateType(entity, "worldOrPreviewEntity")) {
      this.destroyIfOccupiedRail(entity, stage)
    }
    this.entityStorage.deleteAllOfType(entity, "worldOrPreviewEntity")
  }

  /** The carriages in the way become missing, if they are still in the content. */
  private destroyIfOccupiedRail(entity: ProjectEntity, stage: StageNumber): void {
    const worldEntity = this.getWorldEntity(entity, stage)
    if (!worldEntity) return
    for (const carriage of destroyRailIfOccupied(worldEntity)) {
      if (!this.content.hasEntity(carriage) || !carriage.isInStage(stage)) continue
      this.updatePreviewEntity(carriage, stage)
      this.highlights.updateAllHighlights(carriage)
    }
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

  // === Stages and tiles ===

  /** Removes all entities from the stage, and resets its tiles. All of its entities must then be marked as dirty. */
  resetStage(stage: StageNumber): void {
    const surface = this.surfaces.getSurface(stage)
    if (!surface) return
    // Trains first: a ground rail under a train can't be destroyed, and an elevated rail takes the train with it.
    for (const entity of [
      ...surface.find_entities_filtered({ type: Object.keys(trainTypes) }),
      ...surface.find_entities(),
    ]) {
      if (entity.valid && isWorldEntityProjectEntity(entity)) {
        script.raise_script_destroy({ entity })
        entity.destroy()
      }
    }

    for (const tile of surface.find_tiles_filtered({
      name: deconstructibleTiles,
    })) {
      this.tiles.reset(tile.position, stage)
    }

    for (const [x, row] of pairs<PRecord<number, PRecord<number, ProjectTile>>>(this.content.tiles)) {
      for (const [y] of pairs(row)) {
        this.tiles.reset({ x, y }, stage)
      }
    }

    for (const entity of surface.find_entities_filtered({
      type: ["simple-entity-with-owner", "rail-remnants"],
    })) {
      if (entity.name.startsWith(Prototypes.PreviewEntityPrefix)) entity.destroy()
    }
  }

  // === Private helpers ===

  private destroyOutdatedStages(entity: ProjectEntity, { lastStageChanged, oldLastStage, marks }: PendingUpdate): void {
    if (lastStageChanged) this.destroyStagesPastLast(entity, oldLastStage)
    if (!marks) return
    for (const [stage, mark] of marks) {
      const isOutdated = mark == StageMark.Rebuild || (mark == StageMark.Missing && this.getWorldEntity(entity, stage))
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
    const startStage = getFirstOutdatedStage(update)
    const lastStage = entity.lastStageWith(this.settings)
    const { marks } = update
    if (startStage && startStage <= lastStage) this.updateWorldEntitiesInRange(entity, startStage, lastStage, marks)

    if (!marks) return
    for (const [stage] of marks) {
      const isUpdated = startStage != nil && startStage <= stage && stage <= lastStage
      if (isUpdated) continue
      if (entity.isUndergroundBelt()) forceUndergroundType(entity, stage, this)
      this.updateStage(entity, stage, marks)
    }
  }

  private updateChangedWires(entity: ProjectEntity, update: PendingUpdate): void {
    if (update.added || update.wiresChanged) return this.updateWires(entity, entity.firstStage)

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
  ): void {
    assert(startStage >= 1)
    const { firstStage, direction } = entity
    const previewDirection = entity.getPreviewDirection()

    // The previews before the first stage use the first value.
    if (startStage <= firstStage) startStage = 1

    let lastEntityName: string | nil = nil
    let lastPreviewName: string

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

      if (value != nil && marks?.get(stage) != StageMark.Missing) {
        let luaEntity: LuaEntity | nil
        if (existingNormalEntity) {
          luaEntity = updateEntity(existingNormalEntity, value, unstagedValue, direction, changedSinceLastBuilt)
        } else {
          luaEntity = createEntity(surface, entity.position, direction, value, unstagedValue, changedSinceLastBuilt)
        }
        changedSinceLastBuilt = false

        if (luaEntity) {
          WorldPresentation.setEntityUpdateable(luaEntity, stage == firstStage)
          this.replaceWorldOrPreviewEntity(entity, stage, luaEntity)
          continue
        }
      }

      const entityName = (value ?? entity.firstValue).name
      if (entityName != lastEntityName) {
        lastEntityName = entityName
        lastPreviewName = Prototypes.PreviewEntityPrefix + entityName
      }
      this.makePreviewEntity(stage, entity, previewDirection, lastPreviewName!)
    }
  }

  private updateWires(entity: ProjectEntity, startStage: StageNumber): void {
    const lastStage = entity.lastStageWith(this.settings)
    for (const stage of $range(startStage, lastStage)) {
      updateWireConnectionsAtStage(this.content, entity, stage, this)
    }
  }

  /** Does not update wires or highlights. */
  private updateStage(entity: ProjectEntity, stage: StageNumber, marks?: ReadonlyLuaMap<StageNumber, StageMark>): void {
    if (entity.isPastLastStage(stage)) {
      this.destroyWorldOrPreviewEntity(entity, stage)
    } else if (entity.isInStage(stage) && marks?.get(stage) != StageMark.Missing) {
      this.updateWorldEntitiesInRange(entity, stage, stage, marks)
    } else {
      this.updatePreviewEntity(entity, stage)
    }
  }

  private updatePreviewEntity(entity: ProjectEntity, stage: StageNumber): void {
    this.makePreviewEntity(
      stage,
      entity,
      entity.getPreviewDirection(),
      Prototypes.PreviewEntityPrefix + entity.getPropAtStage(stage, "name")[0],
    )
  }

  private deleteWorldEntities(entity: ProjectEntity): void {
    this.destroyAllWorldOrPreviewEntities(entity)
    this.highlights.deleteAllHighlights(entity)
  }

  // === Wires made by Factorio ===

  private findWiresToAdopt(updates: ReadonlyLuaMap<ProjectEntity, PendingUpdate>): ProjectWireConnection[] {
    const result: ProjectWireConnection[] = []
    for (const [entity, { adoptWires }] of updates) {
      if (!adoptWires || !this.content.hasEntity(entity)) continue
      for (const stage of $range(entity.firstStage, entity.lastStageWith(this.settings))) {
        result.push(...findUnsavedWires(this.content, entity, stage, this))
      }
    }
    return result
  }

  private removePolesAndFindBridges(updates: ReadonlyLuaMap<ProjectEntity, PendingUpdate>): ProjectWireConnection[] {
    const stageCount = this.settings.stageCount()
    const neighbors = findNeighborsOfRemovedPoles(this.content, updates, stageCount, this)
    for (const [pole] of updates) {
      if (!isPole(pole) || !this.content.hasEntity(pole)) continue
      // The previews are made later, as for other entities.
      for (const stage of findStagesToRemovePoleFrom(pole, stageCount, this)) {
        this.destroyWorldOrPreviewEntity(pole, stage)
      }
    }
    return findBridges(this.content, neighbors, this)
  }

  private updateBridgeCables(bridges: readonly ProjectWireConnection[]): void {
    const entities = new LuaSet<ProjectEntity>()
    for (const { fromEntity } of bridges) entities.add(fromEntity)
    for (const entity of entities) {
      if (this.content.hasEntity(entity)) this.updateWires(entity, entity.firstStage)
    }
  }

  private removeUnsavedBridges(updates: ReadonlyLuaMap<ProjectEntity, PendingUpdate>): void {
    const neighbors = findNeighborsWithUnsavedBridges(this.content, updates, this.settings.stageCount())
    for (const [neighbor, stages] of neighbors) {
      for (const stage of stages) updateWireConnectionsAtStage(this.content, neighbor, stage, this)
    }
  }

  // === Error highlights ===

  private updateOutdatedErrorHighlights(undergrounds: UndergroundStages): void {
    for (const [entity, stages] of undergrounds) {
      for (const stage of stages) {
        const isErrorShown = this.entityStorage.get(entity, "errorOutline", stage) != nil
        if (isErrorShown == this.hasErrorAt(entity, stage)) continue
        if (this.content.hasEntity(entity)) this.highlights.updateAllHighlights(entity)
        break
      }
    }
  }
}

/** Elevated rails need their supports, and trains and train signals need their rails. */
function inBuildOrder(entities: ProjectEntity[]): ProjectEntity[] {
  const first: ProjectEntity[] = []
  const elevatedRails: ProjectEntity[] = []
  const last: ProjectEntity[] = []
  for (const entity of entities) {
    const type = nameToType.get(entity.firstValue.name)
    if (type == nil) first.push(entity)
    else if (elevatedRailTypes.has(type)) elevatedRails.push(entity)
    else if (movableTypes.has(type) || trainSignalTypes.has(type)) last.push(entity)
    else first.push(entity)
  }
  return [...first, ...elevatedRails, ...last]
}
