import { BlueprintInsertPlan, LuaEntity, LuaTrain, PlayerIndex } from "factorio:runtime"
import { Colors, Settings } from "../../constants"
import { Entity, LuaEntityInfo, NameAndQuality, TrainEntity } from "../../entity/Entity"
import { allowOverlapDifferentDirection, areUpgradeableTypes } from "../../entity/prototype-info"
import { canBeAnyDirection, saveEntity } from "../../entity/save-load"
import {
  applyStageInfoExport,
  fromExportStageDiffs,
  parseStageProperties,
  StageInfoExport,
} from "../../import-export/entity"
import { assertNever } from "../../lib"
import { Pos, Position } from "../../lib/geometry"
import { submitTask } from "../../lib/task"
import { L_Interaction } from "../../locale"
import { ContentMutator, StageMoveResult } from "../content/ContentMutator"
import { ProjectContent } from "../content/ProjectContent"
import {
  getNameAndQuality,
  InserterProjectEntity,
  InternalProjectEntity,
  isWorldEntityProjectEntity,
  LoaderProjectEntity,
  MovableProjectEntity,
  newProjectEntity,
  ProjectEntity,
  StageNumber,
} from "../content/ProjectEntity"
import { DeleteRecord, ExcludeRecord, FirstStageRecord, LastStageRecord, UndoRecord } from "../content/undo-record"
import { ProjectSettings } from "../ProjectSettings"
import { SurfaceProvider } from "../world/EntityHighlights"
import { ProjectTransactions } from "../world/ProjectTransactions"
import { ResyncWithWorldTask } from "../world/stage-tasks"
import { prepareArea } from "../world/surfaces"
import { saveWireConnections, saveWiresOfAllStages } from "../world/wires"
import { WorldPresenter } from "../world/WorldPresentation"
import { createIndicator, createNotification, notifyIfMoveError, notifyIfUpdateError } from "./notifications"
import * as TileActions from "./tile-actions"
import * as UgActions from "./underground-belt-actions"

export declare const enum EntityUpdateResult {
  Updated = "updated",
  NoChange = "no-change",
  CannotRotate = "cannot-rotate",
  CannotUpgradeChangedPair = "cannot-upgrade-changed-pair",
}

export declare const enum WireUpdateResult {
  Updated = "updated",
  NoChange = "no-change",
}

export class ProjectActions {
  readonly content: ProjectContent

  constructor(
    readonly mutator: ContentMutator,
    readonly transactions: ProjectTransactions,
    readonly worldPresenter: WorldPresenter,
    readonly settings: ProjectSettings,
    readonly surfaces: SurfaceProvider,
  ) {
    this.content = mutator.content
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
    return this.transactions.transaction(() => {
      this.transactions.adopt(projectEntity, stage, luaEntity)
      if (stage < projectEntity.firstStage) return this.onPreviewReplaced(projectEntity, stage, byPlayer)
      this.transactions.markDirty(projectEntity, stage)
    })
  }

  private onPreviewReplaced(
    entity: ProjectEntity,
    stage: StageNumber,
    byPlayer: PlayerIndex | nil,
  ): FirstStageRecord | nil {
    const oldStage = entity.firstStage
    const [, record] = this.mutator.setEntityFirstStage(entity, stage)
    if (!record) {
      this.transactions.markForRebuild(entity, stage)
      return nil
    }

    this.notifyMovedFromStage(entity, oldStage, byPlayer)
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
    return this.transactions.transaction(() => {
      const projectEntity = this.addAndAdopt(entity, stage, stagedInfo, items)
      if (projectEntity) this.transactions.adoptWires(projectEntity)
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
    // mutations go through ContentMutator to trigger observer notifications.
    const projectEntity: ProjectEntity = internalEntity
    this.mutator.addEntity(projectEntity)
    this.transactions.adopt(projectEntity, stage, entity)
    return projectEntity
  }

  /** False if the build should be handled as an ordinary one. */
  onEntityRestored(luaEntity: LuaEntity, stage: StageNumber, record: DeleteRecord): boolean {
    const { entity } = record
    if (entity.firstStage != stage) return false

    const flippedToMatchPair = UgActions.fixNewUndergroundBelt(this.content, entity._asMut(), luaEntity, stage)

    return this.transactions.transaction(() => {
      if (!this.mutator.undo(record)) return false
      this.transactions.adopt(entity, stage, luaEntity)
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
        this.transactions.markForRebuild(projectEntity, stage)
      }
      return nil
    }
    return this.mutator.deleteEntity(projectEntity)
  }

  forceDeleteEntity(entity: ProjectEntity): DeleteRecord | nil {
    return this.mutator.deleteEntity(entity)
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

    return this.transactions.transaction(() => {
      const projectEntity = this.getCompatibleAtCurrentStageOrAdd(
        entity,
        stage,
        previousDirection,
        byPlayer,
        stagedInfo,
        items,
      )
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

    this.transactions.transaction(() => {
      this.transactions.adopt(compatible, stage, entity)
      const result = this.setValueFromStagedInfo(compatible, stagedInfo, items, entity)
      // The world has what was pasted, but the content does not.
      if (result != StageMoveResult.Updated) this.transactions.markDirty(compatible, stage)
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
    stagedInfo?: StageInfoExport,
    items?: BlueprintInsertPlan[],
  ): ProjectEntity | nil {
    const compatible = this.content.findCompatibleWithLuaEntity(worldEntity, previousDirection, stage)

    if (!compatible) {
      if (this.hasLeftStage(worldEntity, stage)) return nil
      this.tryAddNewEntity(worldEntity, stage, byPlayer, stagedInfo, items)
      return nil
    }
    if (stage < compatible.firstStage) {
      this.onEntityOverbuilt(compatible, worldEntity, stage, byPlayer)
      return nil
    }

    this.transactions.adopt(compatible, stage, worldEntity)
    return compatible
  }

  /** Whether it belongs to an entity that is past its last stage, so it is removed when the transaction ends. */
  private hasLeftStage(worldEntity: LuaEntity, stage: StageNumber): boolean {
    const entity = this.content.findEntityExact(worldEntity, worldEntity.position, stage, this.worldPresenter)
    return entity != nil && entity.isPastLastStage(stage)
  }

  private tryUpdateEntityFromWorld(
    entity: ProjectEntity,
    stage: StageNumber,
    items: BlueprintInsertPlan[] | nil,
  ): EntityUpdateResult {
    const entitySource = this.worldPresenter.getWorldEntity(entity, stage)
    if (!entitySource) return EntityUpdateResult.NoChange
    return this.handleUpdate(entity, entitySource, stage, entitySource.direction, nil, true, items)
  }

  private tryRotateEntityFromWorld(entity: ProjectEntity, stage: StageNumber): EntityUpdateResult {
    const entitySource = this.worldPresenter.getWorldEntity(entity, stage)
    if (!entitySource) return EntityUpdateResult.NoChange
    return this.handleUpdate(entity, entitySource, stage, entitySource.direction, nil, false, nil)
  }

  private tryUpgradeEntityFromWorld(entity: ProjectEntity, stage: StageNumber): EntityUpdateResult {
    const entitySource = this.worldPresenter.getWorldEntity(entity, stage)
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
        this,
        entity,
        entitySource,
        stage,
        targetDirection,
        targetUpgrade ?? getNameAndQuality(entitySource.name, entitySource.quality.name),
      )
    }

    let result: EntityUpdateResult = EntityUpdateResult.NoChange
    this.transactions.transaction(() => {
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
          this.transactions.markDirty(entity, stage)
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
        this.transactions.markDirty(entity, stage)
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

  // === Underground belt handling ===

  // === Rotation ===

  onEntityRotated(
    entity: LuaEntity,
    stage: StageNumber,
    previousDirection: defines.direction,
    byPlayer: PlayerIndex | nil,
  ): void {
    this.transactions.transaction(() => {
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
    this.transactions.transaction(() => this.handleRotate(projectEntity, stage, byPlayer))
  }

  // === Wires ===

  onWiresPossiblyUpdated(entity: LuaEntity, stage: StageNumber, byPlayer: PlayerIndex | nil): void {
    this.transactions.transaction(() => {
      const projectEntity = this.getCompatibleAtCurrentStageOrAdd(entity, stage, nil, byPlayer)
      if (!projectEntity) return
      const result = this.updateWiresFromWorld(projectEntity, stage)
      if (result != "updated" && result != "no-change") {
        assertNever(result)
      }
    })
  }

  private updateWiresFromWorld(entity: ProjectEntity, stage: StageNumber): WireUpdateResult {
    const connectionsChanged = saveWireConnections(this.mutator, entity, stage, this.worldPresenter)
    if (!connectionsChanged) return WireUpdateResult.NoChange
    return WireUpdateResult.Updated
  }

  // === Upgrade ===

  onEntityMarkedForUpgrade(entity: LuaEntity, stage: StageNumber, byPlayer: PlayerIndex | nil): void {
    this.transactions.transaction(() => {
      const projectEntity = this.getCompatibleAtCurrentStageOrAdd(entity, stage, nil, byPlayer)
      if (!projectEntity) return
      const result = this.tryUpgradeEntityFromWorld(projectEntity, stage)
      notifyIfUpdateError(result, projectEntity, byPlayer)
      // Before the world is updated: an underground belt marked for upgrade is disconnected, and can be flipped by this.
      if (entity.valid) entity.cancel_upgrade(entity.force)
    })
  }

  // === Tools ===

  onCleanupToolUsed(entity: LuaEntity, stage: StageNumber): void {
    const existing = this.content.findCompatibleFromPreviewOrLuaEntity(entity, stage)
    if (existing && this.worldPresenter.hasErrorAt(existing, stage)) {
      this.transactions.markDirty(existing)
    }
  }

  onExcludeFromBlueprintsUsed(entity: LuaEntity, stage: StageNumber, excluded: boolean): ExcludeRecord | nil {
    const projectEntity = this.content.findCompatibleFromPreviewOrLuaEntity(entity, stage)
    return projectEntity && this.mutator.setEntityExcludedFromBlueprints(projectEntity, stage, excluded)
  }

  cancelExcludeFromBlueprints(entity: ProjectEntity, stage: StageNumber): ExcludeRecord | nil {
    return this.mutator.setEntityExcludedFromBlueprints(entity, stage, false)
  }

  onChunkGeneratedForEntity(previewEntity: LuaEntity, stage: StageNumber): void {
    const existing = this.content.findCompatibleFromPreviewOrLuaEntity(previewEntity, stage)
    if (existing) this.transactions.markDirty(existing, stage)
  }

  onEntityForceDeleteUsed(entity: LuaEntity, stage: StageNumber): DeleteRecord | nil {
    const projectEntity = this.content.findCompatibleFromPreviewOrLuaEntity(entity, stage)
    return projectEntity && this.forceDeleteEntity(projectEntity)
  }

  onEntityDied(entity: LuaEntityInfo, stage: StageNumber): void {
    const projectEntity = this.content.findCompatibleWithLuaEntity(entity, nil, stage)
    if (projectEntity) this.transactions.markMissing(projectEntity, stage)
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
    this.transactions.transaction(() => {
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

  // === Props ===

  resetProp<T extends Entity>(entity: ProjectEntity<T>, stage: StageNumber, prop: keyof T): boolean {
    return this.mutator.resetEntityProp(entity, stage, prop)
  }

  movePropDown<T extends Entity>(entity: ProjectEntity<T>, stage: StageNumber, prop: keyof T): boolean {
    return this.mutator.moveEntityPropDown(entity, stage, prop) != nil
  }

  resetAllProps(entity: ProjectEntity, stage: StageNumber): boolean {
    return this.mutator.resetEntityValue(entity, stage)
  }

  moveAllPropsDown(entity: ProjectEntity, stage: StageNumber): boolean {
    return this.mutator.moveEntityValueDown(entity, stage) != nil
  }

  // === Vehicles ===

  resetVehicleLocation(entity: MovableProjectEntity): void {
    const stage = entity.firstStage
    const luaEntity = this.worldPresenter.getWorldEntity(entity, stage)
    if (!luaEntity) {
      this.transactions.markDirty(entity, stage)
      return
    }

    const train = luaEntity.train
    if (!train) {
      this.transactions.markForRebuild(entity, stage)
      return
    }
    // Together, so that all carriages are out of the way before any is built.
    this.transactions.transaction(() => {
      for (const carriage of train.carriages) {
        const projectEntity = this.content.findCompatibleWithLuaEntity(carriage, nil, stage)
        if (projectEntity) this.transactions.markForRebuild(projectEntity, stage)
      }
    })
  }

  setVehicleLocationHere(entity: MovableProjectEntity): void {
    const stage = entity.firstStage
    const luaEntity = this.worldPresenter.getWorldEntity(entity, stage)
    if (!luaEntity) return

    const train = luaEntity.train
    if (train) {
      this.setTrainLocationHere(train, stage)
    } else {
      this.mutator.changeEntityPosition(entity, luaEntity.position)
    }
  }

  private setTrainLocationHere(train: LuaTrain, stage: StageNumber): void {
    const entities = train.carriages

    for (const luaEntity of entities) {
      const projectEntity = this.content.findCompatibleWithLuaEntity(luaEntity, nil, stage)
      if (projectEntity) {
        this.transactions.transaction(() => {
          this.mutator.changeEntityPosition(projectEntity, luaEntity.position)
          assume<ProjectEntity<TrainEntity>>(projectEntity)
          this.mutator.setEntityProp(projectEntity, projectEntity.firstStage, "orientation", luaEntity.orientation)
        })
      } else {
        this.addNewEntity(luaEntity, stage)
      }
    }
  }

  // === Tiles ===

  setTileAtStage(position: Position, stage: StageNumber, value: string | nil): void {
    TileActions.setTileAtStage(this, position, stage, value)
  }

  deleteTile(position: Position): boolean {
    return TileActions.deleteTile(this, position)
  }

  scanProjectForExistingTiles(): void {
    TileActions.scanProjectForExistingTiles(this)
  }

  onTileBuilt(position: Position, name: string, stage: StageNumber): void {
    TileActions.onTileBuilt(this, position, name, stage)
  }

  onTileMined(position: Position, stage: StageNumber): void {
    TileActions.onTileMined(this, position, stage)
  }

  // === Selection tools ===

  onStageDeleteUsed(entity: LuaEntity, stage: StageNumber, byPlayer: PlayerIndex): LastStageRecord | nil {
    return this.handleStageDelete(entity, stage, byPlayer, false)
  }

  onStageDeleteReverseUsed(entity: LuaEntity, stage: StageNumber, byPlayer: PlayerIndex): LastStageRecord | nil {
    return this.handleStageDelete(entity, stage, byPlayer, true)
  }

  private handleStageDelete(
    entity: LuaEntity,
    stage: StageNumber,
    byPlayer: PlayerIndex,
    isReverse: boolean,
  ): LastStageRecord | nil {
    const projectEntity = this.content.findCompatibleFromPreviewOrLuaEntity(entity, stage)
    if (!projectEntity) return
    const player = game.get_player(byPlayer)
    const useNextStage = !!player?.mod_settings[Settings.DeleteAtNextStage]?.value != isReverse
    const newLastStage = useNextStage ? stage : stage - 1
    return this.userSetLastStage(projectEntity, newLastStage, byPlayer)
  }

  onStageDeleteCancelUsed(entity: LuaEntity, stage: StageNumber, byPlayer: PlayerIndex): LastStageRecord | nil {
    const projectEntity = this.content.findCompatibleFromPreviewOrLuaEntity(entity, stage)
    if (!projectEntity || projectEntity.lastStage != stage) return
    return this.userSetLastStage(projectEntity, nil, byPlayer)
  }

  onBringToStageUsed(entity: LuaEntity, stage: StageNumber, byPlayer: PlayerIndex): FirstStageRecord | nil {
    const projectEntity = this.content.findCompatibleFromPreviewOrLuaEntity(entity, stage)
    return projectEntity && this.userBringEntityToStage(projectEntity, stage, byPlayer)
  }

  onBringDownToStageUsed(entity: LuaEntity, stage: StageNumber, byPlayer: PlayerIndex): FirstStageRecord | nil {
    const projectEntity = this.content.findCompatibleFromPreviewOrLuaEntity(entity, stage)
    if (!projectEntity || projectEntity.firstStage <= stage) return
    return this.userBringEntityToStage(projectEntity, stage, byPlayer)
  }

  onSendToStageUsed(
    entity: LuaEntity,
    fromStage: StageNumber,
    toStage: StageNumber,
    onlyIfMatchesFirstStage: boolean,
    byPlayer: PlayerIndex,
  ): FirstStageRecord | nil {
    if (fromStage == toStage) return
    const projectEntity = this.content.findEntityExact(entity, entity.position, fromStage, this.worldPresenter)
    if (!projectEntity || (onlyIfMatchesFirstStage && projectEntity.firstStage != fromStage)) return
    return this.userSendEntityToStage(projectEntity, fromStage, toStage, byPlayer)
  }

  onMoveEntityToStageCustomInput(entity: LuaEntity, stage: StageNumber, byPlayer: PlayerIndex): FirstStageRecord | nil {
    const projectEntity = this.content.findCompatibleFromPreviewOrLuaEntity(entity, stage)
    return projectEntity && this.userMoveEntityToStage(projectEntity, stage, byPlayer)
  }

  rebuildEntity(worldEntity: LuaEntity, stageNumber: StageNumber): void {
    this.transactions.transaction(() => {
      const projectEntity = this.getCompatibleAtCurrentStageOrAdd(worldEntity, stageNumber, nil, nil)
      if (projectEntity) this.transactions.markForRebuild(projectEntity, stageNumber)
    })
  }

  resyncWithWorld(): void {
    submitTask(new ResyncWithWorldTask(this.settings, this.surfaces))
  }

  /**
   * Reads all stages and wires before updating the world, as an update in one stage would also overwrite later stages
   * and wires that are not read yet.
   */
  readWorld(): void {
    this.transactions.transaction(() => {
      for (const stage of $range(1, this.settings.stageCount())) {
        for (const entity of this.surfaces.getSurface(stage)?.find_entities() ?? []) {
          if (isWorldEntityProjectEntity(entity)) this.readWorldEntity(entity, stage)
        }
      }
      for (const entity of this.content.allEntities()) {
        saveWiresOfAllStages(this.mutator, entity, this.settings, this.worldPresenter)
      }
    })
  }

  /** Must be in a transaction. */
  private readWorldEntity(entity: LuaEntity, stage: StageNumber): void {
    if (this.content.findCompatibleWithLuaEntity(entity, nil, stage)) {
      this.onEntityPossiblyUpdated(entity, stage, nil, nil)
      return
    }
    if (!this.destroyIfDifferentDirection(entity, stage, nil)) this.addAndAdopt(entity, stage)
  }

  // === Surface ===

  onSurfaceCleared(stage: StageNumber): void {
    const area = this.content.computeBoundingBox()
    this.transactions.transaction(() => {
      for (const entity of this.content.allEntities()) this.transactions.markMissing(entity, stage)
    })
    if (area) prepareArea(this.surfaces.getSurface(stage)!, area)
  }

  // === User stage actions ===

  userMoveEntityToStage(entity: ProjectEntity, stage: StageNumber, byPlayer: PlayerIndex): FirstStageRecord | nil {
    const oldStage = entity.firstStage
    const [result, record] = this.mutator.setEntityFirstStage(entity, stage)
    if (result == StageMoveResult.Updated) {
      this.notifyMovedFromStage(entity, oldStage, byPlayer)
    } else if (result == StageMoveResult.NoChange) {
      createNotification(entity, byPlayer, [L_Interaction.AlreadyAtFirstStage], true)
    } else {
      notifyIfMoveError(result, entity, byPlayer)
    }
    return record
  }

  userSetLastStage(
    entity: ProjectEntity,
    newLastStage: StageNumber | nil,
    byPlayer: PlayerIndex,
  ): LastStageRecord | nil {
    const [result, record] = this.mutator.setEntityLastStage(entity, newLastStage)
    notifyIfMoveError(result, entity, byPlayer)
    return record
  }

  private userBringEntityToStage(
    entity: ProjectEntity,
    stage: StageNumber,
    byPlayer: PlayerIndex,
  ): FirstStageRecord | nil {
    const oldStage = entity.firstStage
    const [result, record] = this.mutator.setEntityFirstStage(entity, stage)
    notifyIfMoveError(result, entity, byPlayer)
    if (record && oldStage < stage) createIndicator(entity, byPlayer, ">>", Colors.Blueish)
    return record
  }

  private userSendEntityToStage(
    entity: ProjectEntity,
    fromStage: StageNumber,
    toStage: StageNumber,
    byPlayer: PlayerIndex,
  ): FirstStageRecord | nil {
    const [result, record] = this.mutator.setEntityFirstStage(entity, toStage)
    notifyIfMoveError(result, entity, byPlayer)
    if (record && toStage < fromStage) createIndicator(entity, byPlayer, "<<", Colors.Orange)
    return record
  }

  private notifyMovedFromStage(entity: ProjectEntity, oldStage: StageNumber, byPlayer: PlayerIndex | nil): void {
    createNotification(
      entity,
      byPlayer,
      [L_Interaction.EntityMovedFromStage, this.settings.getStageName(oldStage)],
      false,
    )
  }

  // === Undo ===

  /** Undoes what it can. */
  onGestureUndone(records: readonly UndoRecord[]): void {
    this.transactions.transaction(() => {
      for (const i of $range(records.length, 1, -1)) this.mutator.undo(records[i - 1])
    })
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
