import { BlueprintInsertPlan, LuaEntity, PlayerIndex } from "factorio:runtime"
import { Entity, LuaEntityInfo, NameAndQuality } from "../../entity/Entity"
import { allowOverlapDifferentDirection, areUpgradeableTypes, getPrototypeInfo } from "../../entity/prototype-info"
import { canBeAnyDirection, saveEntity } from "../../entity/save-load"
import {
  applyStageInfoExport,
  fromExportStageDiffs,
  parseStageProperties,
  StageInfoExport,
} from "../../import-export/entity"
import { Pos, Position } from "../../lib/geometry"
import { L_Interaction } from "../../locale"
import { StageMoveResult } from "../content/ContentMutator"
import { ProjectContent } from "../content/ProjectContent"
import {
  getNameAndQuality,
  InserterProjectEntity,
  InternalProjectEntity,
  LoaderProjectEntity,
  newProjectEntity,
  ProjectEntity,
  StageNumber,
} from "../content/ProjectEntity"
import { DeleteRecord, FirstStageRecord } from "../content/undo-record"
import { WorldEntityLookup } from "../content/WorldEntityLookup"
import { ProjectSettings } from "../ProjectSettings"
import { recordDeath } from "../world/deaths-this-tick"
import { findCarriagesOnRail } from "../world/occupied-rails"
import { ProjectMutator } from "../world/ProjectMutator"
import { EntityUpdateResult } from "./entity-update-result"
import { createNotification, notifyIfMoveError, notifyIfUpdateError, notifyMovedFromStage } from "./notifications"
import { saveWireConnections } from "./save-wires"
import * as UgActions from "./underground-belt-actions"

interface TileChange {
  readonly position: Position
  /** Nil for the surface's default tile. */
  readonly name?: string | nil
}

/**
 * Handles changes that Factorio made to the world first: the content takes the change, or the world is put back.
 *
 * Returns undo records, instead of adding undo items, as only the event handler knows whether Factorio adds its own.
 */
export class WorldEdits {
  private readonly content: ProjectContent

  constructor(
    private readonly mutator: ProjectMutator,
    private readonly world: WorldEntityLookup,
    private readonly settings: ProjectSettings,
  ) {
    this.content = mutator.content
  }

  transaction<T>(fn: () => T): T {
    return this.mutator.transaction(fn)
  }

  // === Entity creation ===

  onEntityCreated(entity: LuaEntity, stage: StageNumber, byPlayer: PlayerIndex | nil): FirstStageRecord | nil {
    const projectEntity = this.content.findCompatibleWithLuaEntity(entity, nil, stage)
    if (projectEntity) {
      return this.onEntityOverbuilt(projectEntity, entity, stage, byPlayer)
    }
    this.tryAddNewEntity(entity, stage, byPlayer)
    return nil
  }

  private onEntityOverbuilt(
    projectEntity: ProjectEntity,
    luaEntity: LuaEntity,
    stage: StageNumber,
    byPlayer: PlayerIndex | nil,
  ): FirstStageRecord | nil {
    return this.mutator.transaction(() => {
      this.mutator.adopt(projectEntity, stage, luaEntity)
      if (stage < projectEntity.firstStage) return this.onPreviewReplaced(projectEntity, stage, byPlayer)
      this.mutator.markDirty(projectEntity, stage)
    })
  }

  private onPreviewReplaced(
    entity: ProjectEntity,
    stage: StageNumber,
    byPlayer: PlayerIndex | nil,
  ): FirstStageRecord | nil {
    const oldStage = entity.firstStage
    const [, record] = this.mutator.setEntityFirstStage(entity, stage)
    if (!record) return nil

    notifyMovedFromStage(entity, this.settings.getStageName(oldStage), byPlayer)
    return record
  }

  private tryAddNewEntity(
    entity: LuaEntity,
    stage: StageNumber,
    byPlayer: PlayerIndex | nil,
    stagedInfo?: StageInfoExport,
    items?: BlueprintInsertPlan[],
  ): ProjectEntity | nil {
    if (this.destroyIfDifferentDirection(entity, stage, byPlayer)) return nil
    return this.addNewEntity(entity, stage, stagedInfo, items)
  }

  private destroyIfDifferentDirection(entity: LuaEntity, stage: StageNumber, byPlayer: PlayerIndex | nil): boolean {
    if (allowOverlapDifferentDirection.has(entity.type) || !entity.supports_direction) return false
    const existing = this.content.findCompatibleEntity(entity.name, entity.position, nil, stage)
    if (!existing) return false
    entity.destroy()
    createNotification(existing, byPlayer, [L_Interaction.CannotBuildDifferentDirection], false)
    return true
  }

  addNewEntity(
    entity: LuaEntity,
    stage: StageNumber,
    stagedInfo?: StageInfoExport,
    items?: BlueprintInsertPlan[],
  ): ProjectEntity | nil {
    return this.mutator.transaction(() => {
      const projectEntity = this.addAndAdopt(entity, stage, stagedInfo, items)
      if (projectEntity) this.mutator.adoptWires(projectEntity)
      return projectEntity
    })
  }

  /** Must be in a transaction. */
  private addAndAdopt(
    entity: LuaEntity,
    stage: StageNumber,
    stagedInfo?: StageInfoExport,
    items?: BlueprintInsertPlan[],
  ): ProjectEntity | nil {
    const internalEntity = createNewProjectEntity(entity, stage, stagedInfo, items)
    if (!internalEntity) return nil

    UgActions.fixNewUndergroundBelt(this.content, internalEntity, entity, stage)

    // After mutator.addEntity(), treat as ProjectEntity (read-only); all further
    // mutations go through the mutator, so that they reach the world.
    const projectEntity: ProjectEntity = internalEntity
    this.mutator.addEntity(projectEntity)
    this.mutator.adopt(projectEntity, stage, entity)
    return projectEntity
  }

  /** False if the build should be handled as an ordinary one. */
  onEntityRestored(luaEntity: LuaEntity, stage: StageNumber, record: DeleteRecord): boolean {
    const { entity } = record
    if (entity.firstStage != stage) return false

    const flippedToMatchPair = UgActions.fixNewUndergroundBelt(this.content, entity._asMut(), luaEntity, stage)

    return this.mutator.transaction(() => {
      if (!this.mutator.undo(record)) return false
      this.mutator.adopt(entity, stage, luaEntity)
      // The ghost can be changed between the undo and when it is built.
      // If flipped, the world still has the old direction, which is not a rotation by the player.
      const direction = flippedToMatchPair ? nil : luaEntity.direction
      this.handleUpdate(entity, luaEntity, stage, direction, nil, true, nil)
      return true
    })
  }

  // === Entity deletion ===

  onEntityDeleted(entity: LuaEntityInfo, stage: StageNumber): DeleteRecord | nil {
    const projectEntity = this.content.findCompatibleWithLuaEntity(entity, nil, stage)
    return projectEntity && this.maybeDeleteProjectEntity(projectEntity, stage)
  }

  maybeDeleteProjectEntity(projectEntity: ProjectEntity, stage: number): DeleteRecord | nil {
    const firstStage = projectEntity.firstStage
    if (firstStage != stage) {
      if (firstStage < stage) {
        // The old world entity still exists while the event runs.
        this.mutator.markForRebuild(projectEntity, stage)
      }
      return nil
    }
    return this.mutator.deleteEntity(projectEntity)
  }

  // === Entity updates ===

  onEntityPossiblyUpdated(
    entity: LuaEntity,
    stage: StageNumber,
    previousDirection: defines.direction | nil,
    byPlayer: PlayerIndex | nil,
    stagedInfo?: StageInfoExport,
    items?: BlueprintInsertPlan[],
  ): ProjectEntity | nil {
    if (stagedInfo) {
      return this.handlePasteValue(entity, stage, previousDirection, byPlayer, stagedInfo, items)
    }

    return this.mutator.transaction(() => {
      const projectEntity = this.getCompatibleAtCurrentStageOrAdd(entity, stage, previousDirection, byPlayer, items)
      if (!projectEntity) return

      const result = this.tryUpdateEntityFromWorld(projectEntity, stage, items)
      notifyIfUpdateError(result, projectEntity, byPlayer)
      return projectEntity
    })
  }

  private handlePasteValue(
    entity: LuaEntity,
    stage: StageNumber,
    previousDirection: defines.direction | nil,
    byPlayer: PlayerIndex | nil,
    stagedInfo: StageInfoExport,
    items?: BlueprintInsertPlan[],
  ): ProjectEntity | nil {
    const compatible = this.content.findCompatibleWithLuaEntity(entity, previousDirection, stage)
    if (!compatible) {
      return this.tryAddNewEntity(entity, stage, byPlayer, stagedInfo, items)
    }

    this.mutator.transaction(() => {
      this.mutator.adopt(compatible, stage, entity)
      const result = this.setValueFromStagedInfo(compatible, stagedInfo, items, entity)
      // The world has what was pasted, but the content does not.
      if (result != StageMoveResult.Updated) this.mutator.markDirty(compatible, stage)
      notifyIfMoveError(result, compatible, byPlayer)
    })
    return compatible
  }

  /** Adopts `worldEntity`, so what follows must be in the same transaction. */
  private getCompatibleAtCurrentStageOrAdd(
    worldEntity: LuaEntity,
    stage: StageNumber,
    previousDirection: defines.direction | nil,
    byPlayer: PlayerIndex | nil,
    items?: BlueprintInsertPlan[],
  ): ProjectEntity | nil {
    const compatible = this.content.findCompatibleWithLuaEntity(worldEntity, previousDirection, stage)

    if (!compatible) {
      if (this.hasLeftStage(worldEntity, stage)) return nil
      this.tryAddNewEntity(worldEntity, stage, byPlayer, nil, items)
      return nil
    }
    if (stage < compatible.firstStage) {
      this.onEntityOverbuilt(compatible, worldEntity, stage, byPlayer)
      return nil
    }

    this.mutator.adopt(compatible, stage, worldEntity)
    return compatible
  }

  /** Whether it belongs to an entity that is past its last stage, so it is removed when the transaction ends. */
  private hasLeftStage(worldEntity: LuaEntity, stage: StageNumber): boolean {
    const entity = this.content.findEntityExact(worldEntity, worldEntity.position, stage, this.world)
    return entity != nil && entity.isPastLastStage(stage)
  }

  private tryUpdateEntityFromWorld(
    entity: ProjectEntity,
    stage: StageNumber,
    items: BlueprintInsertPlan[] | nil,
  ): EntityUpdateResult {
    const entitySource = this.world.getWorldEntity(entity, stage)
    if (!entitySource) return EntityUpdateResult.NoChange
    return this.handleUpdate(entity, entitySource, stage, entitySource.direction, nil, true, items)
  }

  private tryRotateEntityFromWorld(entity: ProjectEntity, stage: StageNumber): EntityUpdateResult {
    const entitySource = this.world.getWorldEntity(entity, stage)
    if (!entitySource) return EntityUpdateResult.NoChange
    return this.handleUpdate(entity, entitySource, stage, entitySource.direction, nil, false, nil)
  }

  private tryUpgradeEntityFromWorld(entity: ProjectEntity, stage: StageNumber): EntityUpdateResult {
    const entitySource = this.world.getWorldEntity(entity, stage)
    if (!entitySource) return EntityUpdateResult.NoChange

    return this.handleUpdate(entity, entitySource, stage, nil, getUpgradeTarget(entitySource), false, nil)
  }

  private handleUpdate(
    entity: ProjectEntity,
    entitySource: LuaEntity,
    stage: StageNumber,
    targetDirection: defines.direction | nil,
    targetUpgrade: NameAndQuality | nil,
    getBpValue: boolean,
    items: BlueprintInsertPlan[] | nil,
  ): EntityUpdateResult {
    if (entity.isUndergroundBelt()) {
      return UgActions.handleUndergroundBeltUpdate(
        this.mutator,
        entity,
        entitySource,
        stage,
        targetDirection,
        targetUpgrade ?? getNameAndQuality(entitySource.name, entitySource.quality.name),
      )
    }

    let result: EntityUpdateResult = EntityUpdateResult.NoChange
    this.mutator.transaction(() => {
      const rotated = targetDirection && targetDirection != entity.direction && !canBeAnyDirection(entitySource)
      if (rotated) {
        const rotateAllowed = stage == entity.firstStage
        if (rotateAllowed) {
          this.mutator.setEntityDirection(entity, targetDirection)
          const entityType = entitySource.type
          if (entityType == "loader" || entityType == "loader-1x1") {
            assume<LoaderProjectEntity>(entity)
            this.mutator.setTypeProperty(entity, entitySource.loader_type)
          } else if (entityType == "inserter") {
            assume<InserterProjectEntity>(entity)
            const pickup = entity.firstValue.pickup_position
              ? Pos.minus(entitySource.pickup_position, entitySource.position)
              : nil
            const drop = entity.firstValue.drop_position
              ? Pos.minus(entitySource.drop_position, entitySource.position)
              : nil
            this.mutator.setInserterPositions(entity, pickup, drop)
          }
        } else {
          this.mutator.markDirty(entity, stage)
          result = EntityUpdateResult.CannotRotate
          return
        }
      }
      let hasDiff = false
      if (getBpValue && this.applyValueFromWorld(stage, entity, entitySource, items)) {
        hasDiff = true
      } else if (targetUpgrade) {
        this.checkUpgradeType(entity, targetUpgrade.name)
        if (this.mutator.applyEntityUpgrade(entity, stage, targetUpgrade)) {
          hasDiff = true
        }
      }
      if (rotated || hasDiff) {
        result = EntityUpdateResult.Updated
        return
      }

      if (entity.getUnstagedValue(stage)?.items) {
        this.mutator.markDirty(entity, stage)
      }
    })
    return result
  }

  private applyValueFromWorld(
    stage: StageNumber,
    entity: ProjectEntity,
    entitySource: LuaEntity,
    items: BlueprintInsertPlan[] | nil,
  ): boolean {
    const [value, unstagedValue] = saveEntity(entitySource, items)
    if (value == nil) return false

    const hasDiff = this.mutator.adjustEntityValue(entity, stage, value)
    const hasUnstagedDiff = this.mutator.setEntityUnstagedValue(entity, stage, unstagedValue)
    return hasDiff || hasUnstagedDiff
  }

  private checkUpgradeType(existing: ProjectEntity, upgradeType: string): void {
    if (!areUpgradeableTypes(existing.firstValue.name, upgradeType))
      error(` incompatible upgrade from ${existing.firstValue.name} to ${upgradeType}`)
  }

  // === Rotation ===

  onEntityRotated(
    entity: LuaEntity,
    stage: StageNumber,
    previousDirection: defines.direction,
    byPlayer: PlayerIndex | nil,
  ): void {
    this.mutator.transaction(() => {
      const projectEntity = this.getCompatibleAtCurrentStageOrAdd(entity, stage, previousDirection, byPlayer)
      if (projectEntity) this.handleRotate(projectEntity, stage, byPlayer)
    })
  }

  private handleRotate(projectEntity: ProjectEntity, stage: StageNumber, byPlayer: PlayerIndex | nil): void {
    const result = this.tryRotateEntityFromWorld(projectEntity, stage)
    notifyIfUpdateError(result, projectEntity, byPlayer)
  }

  onUndergroundBeltDragRotated(entity: LuaEntity, stage: StageNumber, byPlayer: PlayerIndex): void {
    const projectEntity = this.content.findCompatibleWithLuaEntity(entity, nil, stage)
    if (!projectEntity || !projectEntity.isUndergroundBelt()) return
    if (!entity.rotate()) return
    this.mutator.transaction(() => this.handleRotate(projectEntity, stage, byPlayer))
  }

  // === Wires ===

  onWiresPossiblyUpdated(entity: LuaEntity, stage: StageNumber, byPlayer: PlayerIndex | nil): void {
    this.mutator.transaction(() => {
      const projectEntity = this.getCompatibleAtCurrentStageOrAdd(entity, stage, nil, byPlayer)
      if (projectEntity) saveWireConnections(this.mutator, projectEntity, stage, this.world)
    })
  }

  // === Upgrade ===

  onEntityMarkedForUpgrade(entity: LuaEntity, stage: StageNumber, byPlayer: PlayerIndex | nil): void {
    this.mutator.transaction(() => {
      const projectEntity = this.getCompatibleAtCurrentStageOrAdd(entity, stage, nil, byPlayer)
      if (!projectEntity) return
      const result = this.tryUpgradeEntityFromWorld(projectEntity, stage)
      notifyIfUpdateError(result, projectEntity, byPlayer)
      // Before the world is updated: an underground belt marked for upgrade is disconnected, and can be flipped by this.
      if (entity.valid) entity.cancel_upgrade(entity.force)
    })
  }

  // === Tiles ===

  onTilesBuilt(tiles: readonly TileChange[], stage: StageNumber): void {
    const { blueprintableTiles } = getPrototypeInfo()
    this.setTilesAtStage(
      tiles.map(({ position, name }) => ({ position, name: name && blueprintableTiles.has(name) ? name : nil })),
      stage,
    )
  }

  onTilesMined(tiles: readonly { readonly position: Position }[], stage: StageNumber): void {
    this.setTilesAtStage(
      tiles.map(({ position }) => ({ position })),
      stage,
    )
  }

  setTilesAtStage(tiles: readonly TileChange[], stage: StageNumber): void {
    this.mutator.transaction(() => {
      for (const { position, name } of tiles) this.mutator.setTileAtStage(position, stage, name)
    })
  }

  // === Other events ===

  onChunkGeneratedForEntity(previewEntity: LuaEntity, stage: StageNumber): void {
    // Exact, as a preview can have another direction than its entity, such as for rail supports.
    const existing = this.content.findEntityExact(previewEntity, previewEntity.position, stage, this.world)
    if (existing) this.mutator.markDirty(existing, stage)
  }

  onEntityDied(entity: LuaEntity, stage: StageNumber): void {
    const projectEntity = this.content.findCompatibleWithLuaEntity(entity, nil, stage)
    if (!projectEntity) return
    recordDeath(projectEntity, stage)
    this.mutator.transaction(() => {
      // So that it is out of the way. If it dies while it is being built, it is not known as the world entity yet.
      this.mutator.adopt(projectEntity, stage, entity)
      this.mutator.markForRebuild(projectEntity, stage)
      for (const carriage of findCarriagesOnRail(entity)) this.mutator.markDirty(carriage, stage)
    })
  }

  // === Staged info / value ===

  private setValueFromStagedInfo(
    entity: ProjectEntity,
    info: StageInfoExport,
    items: BlueprintInsertPlan[] | nil,
    luaEntity: LuaEntity,
  ): StageMoveResult {
    const firstValue = info.firstValue ?? savePastedValue(luaEntity, items ?? [])
    if (!firstValue) return StageMoveResult.NoChange
    let moveResult: StageMoveResult = StageMoveResult.Updated
    this.mutator.transaction(() => {
      const targetStage = info.firstStage
      if (targetStage != entity.firstStage) {
        const [result] = this.mutator.setEntityFirstStage(entity, targetStage)
        if (result != StageMoveResult.Updated) {
          moveResult = result
          return
        }
      }
      const lastStage = info.lastStage
      const oldLastStage = entity.lastStage
      if (lastStage != oldLastStage) {
        const [result] = this.mutator.setEntityLastStage(entity, lastStage)
        if (result != StageMoveResult.Updated) {
          moveResult = result
          return
        }
      }

      const stageDiffs = info.stageDiffs ? fromExportStageDiffs(info.stageDiffs) : nil
      this.mutator.setStagedData(entity, firstValue, stageDiffs, parseStageProperties(info))
    })
    return moveResult
  }

  // === Reading and rebuilding ===

  rebuildEntity(worldEntity: LuaEntity, stageNumber: StageNumber): void {
    this.mutator.transaction(() => {
      const projectEntity = this.getCompatibleAtCurrentStageOrAdd(worldEntity, stageNumber, nil, nil)
      if (projectEntity) this.mutator.markForRebuild(projectEntity, stageNumber)
    })
  }

  /** For reading a whole stage: does not save the wires of a new entity. Must be in a transaction. */
  readEntity(entity: LuaEntity, stage: StageNumber): void {
    if (this.content.findCompatibleWithLuaEntity(entity, nil, stage)) {
      this.onEntityPossiblyUpdated(entity, stage, nil, nil)
      return
    }
    if (!this.destroyIfDifferentDirection(entity, stage, nil)) this.addAndAdopt(entity, stage)
  }
}

/** Includes the upgrade that the entity is marked for. */
function savePastedValue(entity: LuaEntity, items: BlueprintInsertPlan[]): Entity | nil {
  const [value] = saveEntity(entity, items)
  const upgrade = getUpgradeTarget(entity)
  return value && upgrade ? { ...value, ...upgrade } : value
}

function getUpgradeTarget(entity: LuaEntity): NameAndQuality | nil {
  const [name, quality] = entity.get_upgrade_target()
  return name && getNameAndQuality(name.name, quality?.name)
}

function createNewProjectEntity(
  entity: LuaEntity,
  stage: StageNumber,
  stageInfo: StageInfoExport | nil,
  items?: BlueprintInsertPlan[],
): InternalProjectEntity | nil {
  if (stageInfo) {
    return createProjectEntityFromStagedInfo(entity, stageInfo, items)
  }
  const [value, unstagedValue] = saveEntity(entity, items)
  if (!value) return nil
  return newProjectEntity(value, entity.position, entity.direction, stage, unstagedValue)
}

function createProjectEntityFromStagedInfo(
  entity: LuaEntity,
  stageInfo: StageInfoExport,
  items: BlueprintInsertPlan[] | nil,
): InternalProjectEntity | nil {
  const [value, unstagedValue] = saveEntity(entity, items)
  if (!value) return nil

  const projectEntity = newProjectEntity(
    stageInfo.firstValue ?? value,
    entity.position,
    entity.direction,
    stageInfo.firstStage,
    unstagedValue,
  )
  applyStageInfoExport(projectEntity, stageInfo)
  return projectEntity
}
