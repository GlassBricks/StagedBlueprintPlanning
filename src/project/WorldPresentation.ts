import { LuaEntity, MapPosition, TileWrite } from "factorio:runtime"
import { Prototypes } from "../constants"
import { UnstagedEntityProps } from "../entity/Entity"
import { destroyRailIfOccupied } from "../entity/occupied-rails"
import { MutableProjectContent } from "../entity/ProjectContent"
import {
  isWorldEntityProjectEntity,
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
  trainTypes,
} from "../entity/prototype-info"
import { registerEntity } from "../entity/registration"
import { createEntity, createPreviewEntity, forceFlipUnderground, updateEntity } from "../entity/save-load"
import { DeleteRecord, RemovalRecord } from "../entity/undo-record"
import { findWireConnection, ProjectWireConnection } from "../entity/wire-connection"
import { findUnsavedWiresBetween, updateWireConnectionsAtStage } from "../entity/wires"
import { deepCompare, Mutable, PRecord, RegisterClass } from "../lib"
import { Position } from "../lib/geometry"
import { submitTask } from "../lib/task"
import { ProjectTile } from "../tiles/ProjectTile"
import { withTileEventsDisabled } from "../tiles/tile-events"
import { EntityHighlights, HasErrorAt, HighlightTypes, SurfaceProvider } from "./EntityHighlights"
import { EntityStorage } from "./EntityStorage"
import { ProjectSettings } from "./ProjectSettings"
import type { PendingUpdate, StageMark, WorldUpdater } from "./ProjectTransactions"
import { RebuildAllStagesTask } from "./stage-tasks"

export interface WorldEntityLookup {
  getWorldOrPreviewEntity(entity: ProjectEntity, stage: StageNumber): LuaEntity | nil
  getWorldEntity(entity: ProjectEntity, stage: StageNumber): LuaEntity | nil
  hasErrorAt(entity: ProjectEntity, stage: StageNumber): boolean
}

export interface WorldPresenter extends WorldEntityLookup {
  rebuildStage(stage: StageNumber): void
  rebuildAllStages(): void

  updateTiles(position: Position, fromStage: StageNumber): TileCollision | nil

  disableAllEntitiesInStage(stage: StageNumber): void
  enableAllEntitiesInStage(stage: StageNumber): void
}

export interface TileCollision {
  stage: StageNumber
  actualValue: string
}

type EntityStages<T extends ProjectEntity = ProjectEntity> = LuaMap<T, LuaSet<StageNumber>>

/** Underground belts, each with the stages where its type in the world may be wrong. */
type UndergroundStages = EntityStages<UndergroundBeltProjectEntity>

/**
 * A wire that Factorio made between two neighbours of a removed pole.
 *
 * It is saved if a player's action took the pole out of that stage. Otherwise the pole is built again, or an undo brings
 * back the wires from before, so the bridge is removed.
 */
interface CableBridge {
  readonly connection: ProjectWireConnection
  readonly removal: RemovalRecord
}

/** By stage, the neighbours of the poles that were removed there. */
type RemovedNeighbors = LuaMap<StageNumber, LuaMap<ProjectEntity, RemovalRecord>>

export interface WorldEntityTypes extends HighlightTypes {
  worldOrPreviewEntity: LuaEntity
}

let nameToType: PrototypeInfo["nameToType"]
let maxUndergroundDistance: number
OnPrototypeInfoLoaded.addListener((info) => {
  ;({ nameToType, maxUndergroundDistance } = info)
})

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
   * Finishes each step for all entities before the next, as entities can be in each other's way, and wires, errors and
   * underground belts depend on other entities.
   *
   * Each step checks which entities are in the content, as updating the world can raise events that delete some.
   */
  onFlush(updates: ReadonlyLuaMap<ProjectEntity, PendingUpdate>): void {
    const { content } = this

    for (const [entity] of updates) {
      if (!content.hasEntity(entity)) this.deleteWorldEntities(entity)
    }
    // Before other poles are removed, whose bridges must not be saved.
    const bridges = this.findBridges(updates)
    for (const [entity, update] of updates) {
      if (content.hasEntity(entity)) this.destroyOutdatedStages(entity, update)
    }

    const inContent: ProjectEntity[] = []
    for (const [entity] of updates) {
      if (content.hasEntity(entity)) inContent.push(entity)
    }
    for (const entity of inBuildOrder(inContent)) {
      if (content.hasEntity(entity)) this.updateChangedStages(entity, updates.get(entity)!)
    }
    const undergrounds: UndergroundStages = new LuaMap()
    for (const [entity, update] of updates) {
      if (entity.isUndergroundBelt()) this.addUndergroundsInLine(undergrounds, entity, update)
    }
    this.flipWrongUndergrounds(undergrounds)
    for (const [entity, update] of updates) {
      if (content.hasEntity(entity)) this.updateChangedWires(entity, update)
    }
    this.removeUnsavedBridges(updates)

    for (const [entity, { lastStageChanged }] of updates) {
      if (!content.hasEntity(entity)) continue
      if (lastStageChanged) this.redrawAllHighlights(entity)
      else this.updateAllHighlights(entity)
    }
    this.updateOutdatedErrorHighlights(undergrounds)
    // Last, as this changes the content, which can lead to another flush.
    this.saveBridges(bridges)
  }

  onStageDiscarded(
    stageNumber: StageNumber,
    deleted: ProjectEntity[],
    updated: ProjectEntity[],
    updatedTiles: MapPosition[],
  ): void {
    for (const entity of deleted) this.deleteWorldEntities(entity)
    for (const entity of updated) this.updateWorldEntities(entity, stageNumber)
    const undergrounds: UndergroundStages = new LuaMap()
    for (const entity of [...deleted, ...updated]) {
      if (entity.isUndergroundBelt()) this.addUndergroundsInLine(undergrounds, entity, { minChangedStage: stageNumber })
    }
    this.flipWrongUndergrounds(undergrounds)
    this.updateOutdatedErrorHighlights(undergrounds)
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

  // === World entities ===

  replaceWorldOrPreviewEntity(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity | nil): void {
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

  // === WorldPresenter ===

  rebuildStage(stage: StageNumber): void {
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
    for (const entity of inBuildOrder(this.content.allEntities())) {
      // Building an entity can raise events that delete others.
      if (this.content.hasEntity(entity)) this.refreshEntity(entity, stage)
    }
  }

  rebuildAllStages(): void {
    submitTask(new RebuildAllStagesTask(this.settings, this.surfaces))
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

  refreshEntity(entity: ProjectEntity, stage: StageNumber): void {
    this.updateStage(entity, stage)
    if (entity.isInStage(stage)) updateWireConnectionsAtStage(this.content, entity, stage, this)
    this.highlights.updateAllHighlights(entity)
  }

  refreshAllEntities(entity: ProjectEntity): void {
    this.updateWorldEntities(entity, 1)
  }

  updateWorldEntities(entity: ProjectEntity, startStage: StageNumber, updateHighlights: boolean = true): void {
    const lastStage = entity.lastStageWith(this.settings)
    if (lastStage < startStage) return
    this.updateWorldEntitiesInRange(entity, startStage, lastStage)
    this.updateWires(entity, startStage)
    if (updateHighlights) this.highlights.updateAllHighlights(entity)
  }

  updateAllHighlights(entity: ProjectEntity): void {
    this.highlights.updateAllHighlights(entity)
  }

  redrawAllHighlights(entity: ProjectEntity): void {
    this.highlights.redrawAllHighlights(entity)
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
    const startStage = getFirstOutdatedStage(update)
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
    if (worldEntity && worldEntity.belt_to_ground_type != entity.firstValue.type) forceFlipUnderground(worldEntity)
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
    const { firstStage, direction } = entity
    const previewDirection = entity.getPreviewDirection()

    // The previews before the first stage use the first value.
    if (startStage <= firstStage) startStage = 1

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

  /** Does not update wires or highlights. */
  private updateStage(entity: ProjectEntity, stage: StageNumber, marks?: ReadonlyLuaMap<StageNumber, StageMark>): void {
    if (entity.isPastLastStage(stage)) {
      this.destroyWorldOrPreviewEntity(entity, stage)
    } else if (entity.isInStage(stage) && marks?.get(stage) != "missing") {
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

  private getChangedStages(entity: ProjectEntity, update: PendingUpdate): StageNumber[] {
    const result: StageNumber[] = []
    const isDeleted = !this.content.hasEntity(entity)
    for (const stage of $range(1, this.settings.stageCount())) {
      const isRemoved = update.lastStageChanged && entity.isPastLastStage(stage)
      if (isDeleted || isRemoved || isOutdatedAt(update, stage)) result.push(stage)
    }
    return result
  }

  // === Bridges ===

  /** Removes the poles that a player's action took out of the world, and finds the bridges that Factorio then made. */
  private findBridges(updates: ReadonlyLuaMap<ProjectEntity, PendingUpdate>): CableBridge[] {
    const removedNeighbors: RemovedNeighbors = new LuaMap()
    for (const [pole, { removal }] of updates) {
      if (!removal || !isPole(pole)) continue
      if (this.content.hasEntity(pole)) this.leaveStages(pole, removal, removedNeighbors)
      else if (removal.kind == "delete") this.addNeighborsOfDeleted(removal, removedNeighbors)
    }

    const result: CableBridge[] = []
    for (const [stage, neighbors] of removedNeighbors) {
      for (const connection of findUnsavedWiresBetween(this.content, neighbors, stage, this)) {
        result.push({ connection, removal: neighbors.get(connection.fromEntity)! })
      }
    }
    return result
  }

  /** The previews are made later, as for other entities. */
  private leaveStages(pole: ProjectEntity, removal: RemovalRecord, removedNeighbors: RemovedNeighbors): void {
    for (const stage of $range(1, this.settings.stageCount())) {
      if (pole.isInStage(stage) || !this.getWorldEntity(pole, stage)) continue
      this.destroyWorldOrPreviewEntity(pole, stage)
      for (const [neighbor] of pole.wireConnections ?? new LuaMap()) {
        addRemovedNeighbor(removedNeighbors, stage, neighbor, removal)
      }
    }
  }

  private addNeighborsOfDeleted(deletion: DeleteRecord, removedNeighbors: RemovedNeighbors): void {
    for (const [, neighborId] of deletion.wires) {
      const neighbor = this.content.findById(neighborId)
      if (!neighbor) continue
      for (const stage of $range(1, this.settings.stageCount())) {
        addRemovedNeighbor(removedNeighbors, stage, neighbor, deletion)
      }
    }
  }

  private saveBridges(bridges: readonly CableBridge[]): void {
    const { content } = this
    for (const { connection, removal } of bridges) {
      const { fromEntity, fromId, toEntity, toId } = connection
      if (!content.hasEntity(fromEntity) || !content.hasEntity(toEntity)) continue
      // It can be made in several stages.
      if (findWireConnection(fromEntity, fromId, toEntity, toId)) continue
      removal.bridges = [...(removal.bridges ?? []), [fromEntity.id, fromId, toEntity.id, toId]]
      content.addWireConnection(connection)
    }
  }

  private removeUnsavedBridges(updates: ReadonlyLuaMap<ProjectEntity, PendingUpdate>): void {
    const neighbors: EntityStages = new LuaMap()
    for (const [pole, update] of updates) {
      if (update.added || !isPole(pole) || !this.content.hasEntity(pole) || !pole.wireConnections) continue
      for (const stage of this.getChangedStages(pole, update)) {
        for (const [neighbor] of pole.wireConnections) {
          if (neighbor.isInStage(stage)) addStage(neighbors, neighbor, stage)
        }
      }
    }
    for (const [neighbor, stages] of neighbors) {
      for (const stage of stages) updateWireConnectionsAtStage(this.content, neighbor, stage, this)
    }
  }

  // === Underground belts ===

  /**
   * Adds every belt that the changed one could connect to, or that could connect past it, in the changed stages. This
   * can be any belt in line, as an update can both make and break connections.
   */
  private addUndergroundsInLine(
    undergrounds: UndergroundStages,
    changed: UndergroundBeltProjectEntity,
    update: PendingUpdate,
  ): void {
    const changedStages = this.getChangedStages(changed, update)
    if (changedStages.length == 0) return
    for (const underground of this.content.findUndergroundsInLine(changed, maxUndergroundDistance)) {
      for (const stage of changedStages) {
        if (underground.isInStage(stage)) addStage(undergrounds, underground, stage)
      }
    }
  }

  /**
   * Flips belts of the wrong type, except where that would make a neighbour wrong. An ordinary update does so too, but
   * depends on whether the neighbour was updated before. Flipping never changes which belts are connected, so one pass
   * is enough. Adds the neighbours that this flips.
   */
  private flipWrongUndergrounds(undergrounds: UndergroundStages): void {
    const flippedNeighbors: [UndergroundBeltProjectEntity, StageNumber][] = []
    for (const [entity, stages] of undergrounds) {
      if (!this.content.hasEntity(entity)) continue
      for (const stage of stages) {
        const worldEntity = this.getWorldEntity(entity, stage)
        if (!worldEntity || worldEntity.belt_to_ground_type == entity.firstValue.type) continue

        const worldNeighbor = worldEntity.underground_belt_neighbour
        const neighbor = worldNeighbor && this.findUnderground(worldNeighbor, stage)
        if (neighbor && worldNeighbor.belt_to_ground_type == neighbor.firstValue.type) continue

        forceFlipUnderground(worldEntity)
        if (neighbor) flippedNeighbors.push([neighbor, stage])
      }
    }
    for (const [neighbor, stage] of flippedNeighbors) addStage(undergrounds, neighbor, stage)
  }

  private updateOutdatedErrorHighlights(undergrounds: UndergroundStages): void {
    for (const [entity, stages] of undergrounds) {
      for (const stage of stages) {
        const isErrorShown = this.entityStorage.get(entity, "errorOutline", stage) != nil
        if (isErrorShown == this.hasErrorAt(entity, stage)) continue
        if (this.content.hasEntity(entity)) this.updateAllHighlights(entity)
        break
      }
    }
  }

  private findUnderground(worldEntity: LuaEntity, stage: StageNumber): UndergroundBeltProjectEntity | nil {
    const entity = this.content.findCompatibleWithLuaEntity(worldEntity, nil, stage)
    if (entity?.isUndergroundBelt()) return entity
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

function isPole(entity: ProjectEntity): boolean {
  return entity.getType() == "electric-pole"
}

function addRemovedNeighbor(
  removedNeighbors: RemovedNeighbors,
  stage: StageNumber,
  neighbor: ProjectEntity,
  removal: RemovalRecord,
): void {
  let neighbors = removedNeighbors.get(stage)
  if (!neighbors) {
    neighbors = new LuaMap()
    removedNeighbors.set(stage, neighbors)
  }
  neighbors.set(neighbor, removal)
}

function addStage<T extends ProjectEntity>(entityStages: EntityStages<T>, entity: T, stage: StageNumber): void {
  let stages = entityStages.get(entity)
  if (!stages) {
    stages = new LuaSet()
    entityStages.set(entity, stages)
  }
  stages.add(stage)
}

function isOutdatedAt(update: PendingUpdate, stage: StageNumber): boolean {
  const startStage = getFirstOutdatedStage(update)
  return (startStage != nil && startStage <= stage) || !!update.marks?.has(stage)
}

/** Ignores marks. Nil if no stage of the entity is out of date. The stage can be past its last stage. */
function getFirstOutdatedStage({ added, minChangedStage, oldLastStage }: PendingUpdate): StageNumber | nil {
  if (added) return 1
  const firstNewStage = oldLastStage && oldLastStage + 1
  if (!minChangedStage || !firstNewStage) return minChangedStage ?? firstNewStage
  return math.min(minChangedStage, firstNewStage)
}
