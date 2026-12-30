import { BlueprintInsertPlan, LocalisedString, LuaEntity, LuaTrain, PlayerIndex } from "factorio:runtime"
import { Colors, Settings } from "../../constants"
import { Entity, LuaEntityInfo, TrainEntity } from "../../entity/Entity"
import { MutableProjectContent, StageMoveResult } from "../../entity/ProjectContent"
import {
  getNameAndQuality,
  InserterProjectEntity,
  InternalProjectEntity,
  isWorldEntityProjectEntity,
  LoaderProjectEntity,
  MovableProjectEntity,
  NameAndQuality,
  newProjectEntity,
  ProjectEntity,
  StageNumber,
} from "../../entity/ProjectEntity"
import { allowOverlapDifferentDirection, areUpgradeableTypes } from "../../entity/prototype-info"
import { canBeAnyDirection, saveEntity } from "../../entity/save-load"
import { DeleteRecord, ExcludeRecord, FirstStageRecord, LastStageRecord, UndoRecord } from "../../entity/undo-record"
import { saveWireConnections } from "../../entity/wires"
import {
  applyStageInfoExport,
  fromExportStageDiffs,
  parseStageProperties,
  StageInfoExport,
} from "../../import-export/entity"
import { assertNever, RegisterClass } from "../../lib"
import { Pos, Position } from "../../lib/geometry"
import { LoopTask, submitTask } from "../../lib/task"
import { L_GuiTasks, L_Interaction } from "../../locale"
import { SurfaceProvider } from "../EntityHighlights"
import { ProjectId } from "../Project"
import { ProjectSettings } from "../ProjectSettings"
import { ProjectTransactions } from "../ProjectTransactions"
import { prepareArea } from "../surfaces"
import { WorldPresenter } from "../WorldPresentation"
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

@RegisterClass("ProjectActions")
export class ProjectActions {
  valid = true

  constructor(
    readonly projectId: ProjectId,
    readonly content: MutableProjectContent,
    readonly transactions: ProjectTransactions,
    readonly worldPresenter: WorldPresenter,
    readonly settings: ProjectSettings,
    readonly surfaces: SurfaceProvider,
  ) {}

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
    const [, record] = this.content.setEntityFirstStage(entity, stage)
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
  ): void {
    if (this.destroyIfDifferentDirection(entity, stage, byPlayer)) return
    this.addNewEntity(entity, stage, stagedInfo, items)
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
      if (projectEntity) this.flushAndSaveWires(projectEntity, stage)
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

    // After content.addEntity(), treat as ProjectEntity (read-only); all further
    // mutations go through MutableProjectContent to trigger observer notifications.
    const projectEntity: ProjectEntity = internalEntity
    this.content.addEntity(projectEntity)
    this.transactions.adopt(projectEntity, stage, entity)
    return projectEntity
  }

  /** False if the build should be handled as an ordinary one. */
  onEntityRestored(luaEntity: LuaEntity, stage: StageNumber, record: DeleteRecord): boolean {
    const { entity } = record
    if (entity.firstStage != stage) return false

    UgActions.fixNewUndergroundBelt(this.content, entity._asMut(), luaEntity, stage)

    return this.transactions.transaction(() => {
      if (!this.content.undo(record)) return false
      this.transactions.adopt(entity, stage, luaEntity)
      // The ghost can be changed between the undo and when it is built.
      this.tryUpdateEntityFromWorld(entity, stage, nil)
      this.flushAndSaveWires(entity, stage)
      return true
    })
  }

  /** Saves the wires that Factorio connected by itself, for which the world entities of later stages must exist. */
  private flushAndSaveWires(addedEntity: ProjectEntity, stage: StageNumber): void {
    this.transactions.flush()
    this.saveWiresOfAdded(addedEntity, stage)
  }

  private saveWiresOfAdded(entity: ProjectEntity, stage: StageNumber): void {
    saveWireConnections(this.content, entity, stage, entity.lastStageWith(this.settings), this.worldPresenter)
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
    return this.content.deleteEntity(projectEntity)
  }

  forceDeleteEntity(entity: ProjectEntity): DeleteRecord | nil {
    return this.content.deleteEntity(entity)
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
      this.tryAddNewEntity(entity, stage, byPlayer, stagedInfo, items)
      return nil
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
          this.content.setEntityDirection(entity, targetDirection)
          const entityType = entitySource.type
          if (entityType == "loader" || entityType == "loader-1x1") {
            assume<LoaderProjectEntity>(entity)
            this.content.setTypeProperty(entity, entitySource.loader_type)
          } else if (entityType == "inserter") {
            assume<InserterProjectEntity>(entity)
            const pickup = entity.firstValue.pickup_position
              ? Pos.minus(entitySource.pickup_position, entitySource.position)
              : nil
            const drop = entity.firstValue.drop_position
              ? Pos.minus(entitySource.drop_position, entitySource.position)
              : nil
            this.content.setInserterPositions(entity, pickup, drop)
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
        if (this.content.applyEntityUpgrade(entity, stage, targetUpgrade)) {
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

    const hasDiff = this.content.adjustEntityValue(entity, stage, value)
    const hasUnstagedDiff = this.content.setEntityUnstagedValue(entity, stage, unstagedValue)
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

    if (!projectEntity.isUndergroundBelt()) return
    // The rotation can replace the world entity, and change what it is paired with.
    this.transactions.flush()
    const worldPair = this.worldPresenter.getWorldEntity(projectEntity, stage)?.underground_belt_neighbour
    // A ghost pair is not a mod-tracked entity; never adopt/revive it (would turn the player's
    // ghost into a real entity).
    if (!worldPair || worldPair.type == "entity-ghost") return
    this.getCompatibleAtCurrentStageOrAdd(worldPair, stage, nil, byPlayer)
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
    const connectionsChanged = saveWireConnections(this.content, entity, stage, stage, this.worldPresenter)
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
    return projectEntity && this.content.setEntityExcludedFromBlueprints(projectEntity, stage, excluded)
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
        const [result] = this.content.setEntityFirstStage(entity, targetStage)
        if (result != StageMoveResult.Updated) {
          moveResult = result
          return
        }
      }
      const lastStage = info.lastStage
      const oldLastStage = entity.lastStage
      if (lastStage != oldLastStage) {
        const [result] = this.content.setEntityLastStage(entity, lastStage)
        if (result != StageMoveResult.Updated) {
          moveResult = result
          return
        }
      }

      const stageDiffs = info.stageDiffs ? fromExportStageDiffs(info.stageDiffs) : nil
      this.content.setStagedData(entity, firstValue, stageDiffs, parseStageProperties(info))
    })
    return moveResult
  }

  // === Props ===

  resetProp<T extends Entity>(entity: ProjectEntity<T>, stage: StageNumber, prop: keyof T): boolean {
    return this.content.resetEntityProp(entity, stage, prop)
  }

  movePropDown<T extends Entity>(entity: ProjectEntity<T>, stage: StageNumber, prop: keyof T): boolean {
    return this.content.moveEntityPropDown(entity, stage, prop) != nil
  }

  resetAllProps(entity: ProjectEntity, stage: StageNumber): boolean {
    return this.content.resetEntityValue(entity, stage)
  }

  moveAllPropsDown(entity: ProjectEntity, stage: StageNumber): boolean {
    return this.content.moveEntityValueDown(entity, stage) != nil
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
      this.content.changeEntityPosition(entity, luaEntity.position)
    }
  }

  private setTrainLocationHere(train: LuaTrain, stage: StageNumber): void {
    const entities = train.carriages

    for (const luaEntity of entities) {
      const projectEntity = this.content.findCompatibleWithLuaEntity(luaEntity, nil, stage)
      if (projectEntity) {
        this.transactions.transaction(() => {
          this.content.changeEntityPosition(projectEntity, luaEntity.position)
          assume<ProjectEntity<TrainEntity>>(projectEntity)
          this.content.setEntityProp(projectEntity, projectEntity.firstStage, "orientation", luaEntity.orientation)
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
    submitTask(new ResyncWithWorldTask(this))
  }

  /**
   * Reads all stages and the wires of new entities before updating the world, as an update in one stage would also
   * overwrite later stages and wires that are not read yet.
   */
  readWorld(): void {
    this.transactions.transaction(() => {
      const addedAtStage = new LuaMap<ProjectEntity, StageNumber>()
      for (const stage of $range(1, this.settings.stageCount())) {
        for (const entity of this.surfaces.getSurface(stage)?.find_entities() ?? []) {
          if (!isWorldEntityProjectEntity(entity)) continue
          const added = this.readWorldEntity(entity, stage)
          if (added) addedAtStage.set(added, stage)
        }
      }
      for (const [entity, stage] of addedAtStage) {
        if (this.content.hasEntity(entity)) this.saveWiresOfAdded(entity, stage)
      }
    })
  }

  /** Must be in a transaction, and does not flush. Returns the entity if it was added. */
  private readWorldEntity(entity: LuaEntity, stage: StageNumber): ProjectEntity | nil {
    if (this.content.findCompatibleWithLuaEntity(entity, nil, stage)) {
      this.onEntityPossiblyUpdated(entity, stage, nil, nil)
      return nil
    }
    if (this.destroyIfDifferentDirection(entity, stage, nil)) return nil
    return this.addAndAdopt(entity, stage)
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
    const [result, record] = this.content.setEntityFirstStage(entity, stage)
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
    const [result, record] = this.content.setEntityLastStage(entity, newLastStage)
    notifyIfMoveError(result, entity, byPlayer)
    return record
  }

  private userBringEntityToStage(
    entity: ProjectEntity,
    stage: StageNumber,
    byPlayer: PlayerIndex,
  ): FirstStageRecord | nil {
    const oldStage = entity.firstStage
    const [result, record] = this.content.setEntityFirstStage(entity, stage)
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
    const [result, record] = this.content.setEntityFirstStage(entity, toStage)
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
    if (!this.valid) return
    this.transactions.transaction(() => {
      for (const i of $range(records.length, 1, -1)) this.content.undo(records[i - 1])
    })
  }
}

/** Step 0 reads the world, and step i rebuilds stage i. */
@RegisterClass("ResyncWithWorldTask")
export class ResyncWithWorldTask extends LoopTask {
  constructor(readonly actions: ProjectActions) {
    super(1 + actions.settings.stageCount())
  }

  override getTitle(): LocalisedString {
    return [L_GuiTasks.ResyncWithWorld]
  }

  protected override doStep(i: number): void {
    if (i == 0) this.actions.readWorld()
    else this.actions.worldPresenter.rebuildStage(i)
  }

  protected getTitleForStep(step: number): LocalisedString {
    if (step == 0) return [L_GuiTasks.ReadingWorld]
    return [L_GuiTasks.RebuildingStage, this.actions.settings.getStageName(step)]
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
