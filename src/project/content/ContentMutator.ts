// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { Entity, NameAndQuality, UnstagedEntityProps } from "../../entity/Entity"
import { allowOverlapDifferentDirection, OnPrototypeInfoLoaded, PrototypeInfo } from "../../entity/prototype-info"
import { PRecord, shallowCopy } from "../../lib"
import { Position } from "../../lib/geometry"
import { InternalProjectContent, ProjectContent } from "./ProjectContent"
import {
  InserterProjectEntity,
  ProjectEntity,
  StageDiffs,
  StageNumber,
  StagePropertiesData,
  UndergroundBeltProjectEntity,
} from "./ProjectEntity"
import { InternalProjectTile } from "./ProjectTile"
import type { StageDiff } from "./stage-diff"
import { normalizeStagedData } from "./staged-data-normalize"
import { copyStages } from "./StagedValue"
import {
  DeleteRecord,
  ExcludeRecord,
  FirstStageRecord,
  foldStillApplies,
  getSettingsChange,
  hasValueAtStage,
  LastStageRecord,
  SavedWire,
  SettingsRecord,
  UndoRecord,
} from "./undo-record"
import { getDirectionalInfo, ProjectWireConnection } from "./wire-connection"

let nameToType: PrototypeInfo["nameToType"]
OnPrototypeInfoLoaded.addListener((info) => {
  ;({ nameToType } = info)
})

export declare const enum StageMoveResult {
  Updated = "updated",
  NoChange = "no-change",
  CannotMovePastLastStage = "cannot-move-past-last-stage",
  CannotMoveBeforeFirstStage = "cannot-move-before-first-stage",
  IntersectsAnotherEntity = "intersects-another-entity",
  EntityIsPersistent = "entity-is-persistent",
}

/**
 * Changes content by its rules. Holds no data, so it is never in `storage`.
 *
 * Changes do not reach any world, so this is only for content without a project. For a project, use `ProjectMutator`.
 */
export class ContentMutator {
  readonly content: ProjectContent

  constructor(protected readonly internal: InternalProjectContent) {
    this.content = internal
  }

  /** Normalizes the entity's staged data. The entity's id must not be in use. */
  addEntity(entity: ProjectEntity): void {
    assert(!this.content.findById(entity.id), "The entity's id is in use")
    normalizeStagedData(entity._asMut())
    this.internal.addToIndex(entity)

    this.onEntityAdded(entity)
  }

  /** Nil if the entity is not in the content. */
  deleteEntity(entity: ProjectEntity): DeleteRecord | nil {
    if (!this.content.hasEntity(entity)) return nil
    this.internal.removeFromIndex(entity)

    const record: DeleteRecord = { kind: "delete", epoch: this.internal.epoch, entity, wires: getSavedWires(entity) }
    entity._asMut().removeAllWireConnections()
    this.onEntityDeleted(entity, record)
    return record
  }

  /** False if refused. May notify more than once about an entity. */
  undo(record: UndoRecord): boolean {
    if (record.epoch != this.internal.epoch) return false
    switch (record.kind) {
      case "first-stage":
        return this.undoFirstStageMove(record)
      case "last-stage":
        return this.undoLastStageMove(record)
      case "delete":
        return this.undoDelete(record)
      case "exclude":
        return this.undoExclude(record)
      case "settings":
        return this.undoSettingsEdit(record)
    }
  }

  private undoFirstStageMove({ entity: id, oldStage, newStage, fold }: FirstStageRecord): boolean {
    const entity = this.content.findById(id)
    if (!entity || isRefusal(this.checkFirstStageMove(entity, oldStage))) return false

    const foldToRestore = entity.firstStage == newStage && fold && foldStillApplies(entity, fold) ? fold : nil
    this.setEntityFirstStage(entity, oldStage)
    if (foldToRestore) {
      entity._asMut().restoreFold(foldToRestore)
      this.onEntityChanged(entity, oldStage)
    }
    return true
  }

  private undoLastStageMove({ entity: id, oldLastStage, newLastStage, dropped }: LastStageRecord): boolean {
    const entity = this.content.findById(id)
    if (!entity || isRefusal(this.checkLastStageMove(entity, oldLastStage))) return false

    const droppedToRestore = entity.lastStage == newLastStage ? dropped : nil
    this.setEntityLastStage(entity, oldLastStage)
    if (droppedToRestore) {
      entity._asMut().restoreDroppedData(droppedToRestore)
      this.onEntityChanged(entity, newLastStage! + 1)
    }
    return true
  }

  private undoDelete({ entity, wires }: DeleteRecord): boolean {
    // The id is in use if the entity was already restored, from another copy of the same deletion tag.
    if (this.content.findById(entity.id) || this.isPositionTaken(entity)) return false

    this.addEntity(entity)
    for (const [fromId, otherEntityId, toId] of wires) {
      const toEntity = this.content.findById(otherEntityId)
      if (toEntity) this.addWireConnection({ fromEntity: entity, fromId, toEntity, toId })
    }
    return true
  }

  private undoExclude({ entity: id, stage, wasExcluded }: ExcludeRecord): boolean {
    const entity = this.content.findById(id)
    if (!entity || !entity.isInStage(stage)) return false
    this.setEntityExcludedFromBlueprints(entity, stage, wasExcluded)
    return true
  }

  private undoSettingsEdit({ entity: id, stage, oldValue, newValue, dropped }: SettingsRecord): boolean {
    const entity = this.content.findById(id)
    if (!entity || !hasValueAtStage(entity, stage, newValue)) return false

    const toRestore: PRecord<StageNumber, StageDiff<Entity>> = { [stage]: oldValue }
    for (const [droppedStage, diff] of pairs(dropped)) {
      if (hasValueAtStage(entity, droppedStage, diff)) toRestore[droppedStage] = diff
    }
    entity._asMut()._applyDiffs(toRestore)
    this.onEntityChanged(entity, stage)
    return true
  }

  private isPositionTaken(entity: ProjectEntity): boolean {
    const { firstStage, lastStage } = entity
    const existing = this.findFirstAtSamePosition(entity, firstStage)
    return existing != nil && (lastStage == nil || existing.firstStage <= lastStage)
  }

  /**
   * Of the entities that are at `stage` or later, finds the one that starts earliest. Can be the entity itself.
   *
   * Matches as when building: a different direction only fits in the same position for some entity types.
   */
  private findFirstAtSamePosition(entity: ProjectEntity, stage: StageNumber): ProjectEntity | nil {
    const type = entity.getType()
    const allowsDifferentDirection = type != nil && allowOverlapDifferentDirection.has(type)
    return allowsDifferentDirection
      ? this.findCompatibleWithExistingEntity(entity, stage)
      : this.content.findCompatibleEntity(entity.firstValue.name, entity.position, nil, stage)
  }

  private findCompatibleWithExistingEntity(entity: ProjectEntity, stage: StageNumber): ProjectEntity | nil {
    const name = entity.firstValue.name
    return this.content.findCompatibleWithLuaEntity(
      {
        name,
        type: nameToType.get(name) ?? ("unknown" as never),
        position: entity.position,
        direction: entity.direction,
        belt_to_ground_type: entity.isUndergroundBelt() ? entity.firstValue.type : nil,
      },
      nil,
      stage,
    )
  }

  /** Nil for the surface's default tile. */
  setTileAtStage(position: Position, stage: StageNumber, value: string | nil): void {
    if (this.internal.setTileAtStage(position, stage, value)) this.onTileChanged(position, stage)
  }

  changeEntityPosition(entity: ProjectEntity, position: Position): boolean {
    if (!this.content.hasEntity(entity)) return false
    const { x, y } = entity.position
    if (x == position.x && y == position.y) return false
    this.internal.setPosition(entity, position)
    this.onEntityChanged(entity, entity.firstStage)
    return true
  }

  /** Does not notify, as nothing else changes in the other stages. The world must use the new stage numbers. */
  insertStage(stageNumber: StageNumber): void {
    this.internal.renewEpoch()
    for (const [, entity] of this.internal.byId) {
      entity._asMut().insertStage(stageNumber)
    }
    for (const [, r] of pairs<PRecord<number, PRecord<number, InternalProjectTile>>>(this.internal.tiles)) {
      for (const [, tile] of pairs(r)) {
        tile.insertStage(stageNumber)
      }
    }
  }

  /** Does not notify. The stage before it, or the new first stage, must be rebuilt. */
  mergeStage(stageNumber: StageNumber): void {
    this.internal.renewEpoch()
    for (const [, entity] of this.internal.byId) {
      entity._asMut().mergeStage(stageNumber)
    }
    for (const [, r] of pairs<PRecord<number, PRecord<number, InternalProjectTile>>>(this.internal.tiles)) {
      for (const [, tile] of pairs(r)) {
        tile.mergeStage(stageNumber)
      }
    }
  }

  discardStage(stageNumber: StageNumber): void {
    this.internal.renewEpoch()
    const deleted: ProjectEntity[] = []
    const updated: ProjectEntity[] = []
    for (const [, entity] of this.internal.byId) {
      if (entity.firstStage == stageNumber && !entity.isPersistent()) {
        deleted.push(entity)
      } else {
        if (entity._asMut().discardStage(stageNumber)) {
          updated.push(entity)
        }
      }
    }
    // Afterwards, as the notifications need the new stage numbers of all entities.
    for (const entity of deleted) this.deleteEntity(entity)
    for (const entity of updated) this.onEntityChanged(entity, stageNumber)

    const updatedTiles: Position[] = []
    for (const [x, r] of pairs<PRecord<number, PRecord<number, InternalProjectTile>>>(this.internal.tiles)) {
      for (const [y, tile] of pairs(r)) {
        if (tile.discardStage(stageNumber)) updatedTiles.push({ x, y })
      }
    }
    for (const position of updatedTiles) {
      const { x, y } = position
      if (this.internal.tiles.get(x, y)!.isEmpty()) this.internal.tiles.delete(x, y)
      this.onTileChanged(position, stageNumber)
    }
  }

  setEntityDirection(entity: ProjectEntity, direction: defines.direction): void {
    entity._asMut().direction = direction
    this.onEntityChanged(entity, entity.firstStage)
  }

  /** Only moves the entity, and gives a record, if the result is `Updated`. */
  setEntityFirstStage(
    entity: ProjectEntity,
    stage: StageNumber,
  ): LuaMultiReturn<[result: StageMoveResult, record?: FirstStageRecord]> {
    const result = this.checkFirstStageMove(entity, stage)
    if (result != StageMoveResult.Updated) return $multi(result)

    const oldFirstStage = entity.firstStage
    const oldLastStage = entity.lastStage
    const fold = entity._asMut().setFirstStage(stage)
    this.onEntityChanged(entity, math.min(stage, oldFirstStage))
    if (entity.lastStage != oldLastStage) {
      this.onEntityLastStageChanged(entity, oldLastStage)
    }
    return $multi(result, {
      kind: "first-stage",
      epoch: this.internal.epoch,
      entity: entity.id,
      oldStage: oldFirstStage,
      newStage: stage,
      fold,
    })
  }

  /** Only moves the last stage, and gives a record, if the result is `Updated`. */
  setEntityLastStage(
    entity: ProjectEntity,
    stage: StageNumber | nil,
  ): LuaMultiReturn<[result: StageMoveResult, record?: LastStageRecord]> {
    const result = this.checkLastStageMove(entity, stage)
    if (result != StageMoveResult.Updated) return $multi(result)

    const oldLastStage = entity.lastStage
    const dropped = entity._asMut().setLastStage(stage)
    this.onEntityLastStageChanged(entity, oldLastStage)
    return $multi(result, {
      kind: "last-stage",
      epoch: this.internal.epoch,
      entity: entity.id,
      oldLastStage,
      newLastStage: stage,
      dropped,
    })
  }

  private checkFirstStageMove(entity: ProjectEntity, stage: StageNumber): StageMoveResult {
    if (entity.isPersistent() && stage != 1) return StageMoveResult.EntityIsPersistent
    if (entity.firstStage == stage) return StageMoveResult.NoChange
    if (entity.isMovable()) return StageMoveResult.Updated
    if (entity.lastStage && stage > entity.lastStage) return StageMoveResult.CannotMovePastLastStage
    if (this.hasEntityBelow(entity, stage)) return StageMoveResult.IntersectsAnotherEntity
    return StageMoveResult.Updated
  }

  private checkLastStageMove(entity: ProjectEntity, stage: StageNumber | nil): StageMoveResult {
    if (entity.isPersistent()) return StageMoveResult.EntityIsPersistent
    if (entity.isMovable() || entity.lastStage == stage) return StageMoveResult.NoChange
    if (stage != nil && stage < entity.firstStage) return StageMoveResult.CannotMoveBeforeFirstStage
    if (this.hasEntityAbove(entity, stage)) return StageMoveResult.IntersectsAnotherEntity
    return StageMoveResult.Updated
  }

  /** Whether another entity is in the stages from `newFirstStage` up to this entity. */
  private hasEntityBelow(entity: ProjectEntity, newFirstStage: StageNumber): boolean {
    if (newFirstStage >= entity.firstStage) return false
    const found = this.findFirstAtSamePosition(entity, newFirstStage)
    return found != nil && found != entity
  }

  /** Whether another entity is in the stages from this entity up to `newLastStage`. */
  private hasEntityAbove(entity: ProjectEntity, newLastStage: StageNumber | nil): boolean {
    const { lastStage } = entity
    if (lastStage == nil || (newLastStage != nil && newLastStage < lastStage)) return false
    const found = this.findFirstAtSamePosition(entity, lastStage + 1)
    return found != nil && (newLastStage == nil || found.firstStage <= newLastStage)
  }

  adjustEntityValue(entity: ProjectEntity, stage: StageNumber, value: Entity): boolean {
    const changed = entity._asMut().adjustValueAtStage(stage, value)
    if (changed) this.onEntityChanged(entity, stage)
    return changed
  }

  setEntityProp<T extends Entity, K extends keyof T>(
    entity: ProjectEntity<T>,
    stage: StageNumber,
    prop: K,
    value: T[K],
  ): boolean {
    const changed = entity._asMut().setPropAtStage(stage, prop, value)
    if (changed) this.onEntityChanged(entity, stage)
    return changed
  }

  applyEntityUpgrade(entity: ProjectEntity, stage: StageNumber, upgrade: NameAndQuality): boolean {
    const changed = entity._asMut().applyUpgradeAtStage(stage, upgrade)
    if (changed) this.onEntityChanged(entity, stage)
    return changed
  }

  resetEntityValue(entity: ProjectEntity, stage: StageNumber): SettingsRecord | nil {
    return this.editSettings(entity, () => (entity._asMut().resetValue(stage) ? stage : nil))
  }

  resetEntityProp<T extends Entity, K extends keyof T>(
    entity: ProjectEntity<T>,
    stage: StageNumber,
    prop: K,
  ): SettingsRecord | nil {
    return this.editSettings(entity, () => (entity._asMut().resetProp(stage, prop) ? stage : nil))
  }

  /** The record has the stage that the value moved to. */
  moveEntityValueDown(entity: ProjectEntity, stage: StageNumber): SettingsRecord | nil {
    return this.editSettings(entity, () => entity._asMut().moveValueDown(stage))
  }

  /** The record has the stage that the property moved to. */
  moveEntityPropDown<T extends Entity, K extends keyof T>(
    entity: ProjectEntity<T>,
    stage: StageNumber,
    prop: K,
  ): SettingsRecord | nil {
    return this.editSettings(entity, () => entity._asMut().movePropDown(stage, prop))
  }

  /** `edit` returns the first stage whose value changed, if any. */
  private editSettings(entity: ProjectEntity, edit: () => StageNumber | nil): SettingsRecord | nil {
    const before = {
      firstValue: shallowCopy(entity.firstValue),
      stageDiffs: entity.stageDiffs && copyStages(entity.stageDiffs),
    }
    const stage = edit()
    if (stage == nil) return nil
    this.onEntityChanged(entity, stage)
    return {
      kind: "settings",
      epoch: this.internal.epoch,
      entity: entity.id,
      stage,
      ...getSettingsChange(before, entity, stage),
    }
  }

  /** Replaces all staged data except the first and last stage. Takes over the given tables. */
  setStagedData(
    entity: ProjectEntity,
    firstValue: Entity,
    stageDiffs: StageDiffs | nil,
    stageProperties: StagePropertiesData | nil,
  ): void {
    entity._asMut().setStagedData(firstValue, stageDiffs, stageProperties)
    this.onEntityChanged(entity, entity.firstStage)
  }

  setEntityUnstagedValue(entity: ProjectEntity, stage: StageNumber, value: UnstagedEntityProps | nil): boolean {
    const changed = entity._asMut().setUnstagedValue(stage, value)
    if (changed) this.onEntityChanged(entity, stage)
    return changed
  }

  /** Nil if nothing changed, or if the entity is not in that stage. */
  setEntityExcludedFromBlueprints(entity: ProjectEntity, stage: StageNumber, excluded: boolean): ExcludeRecord | nil {
    if (!entity.isInStage(stage)) return nil
    const changed = entity._asMut().setExcludedFromBlueprints(stage, excluded)
    if (!changed) return nil
    this.onEntityChanged(entity, stage)
    return { kind: "exclude", epoch: this.internal.epoch, entity: entity.id, stage, wasExcluded: !excluded }
  }

  addWireConnection(connection: ProjectWireConnection): void {
    connection.fromEntity._asMut().addOneWayWireConnection(connection)
    connection.toEntity._asMut().addOneWayWireConnection(connection)
    this.onWiresChanged(connection.fromEntity)
    this.onWiresChanged(connection.toEntity)
  }

  removeWireConnection(connection: ProjectWireConnection): void {
    connection.fromEntity._asMut().removeOneWayWireConnection(connection)
    connection.toEntity._asMut().removeOneWayWireConnection(connection)
    this.onWiresChanged(connection.fromEntity)
    this.onWiresChanged(connection.toEntity)
  }

  setTypeProperty(entity: UndergroundBeltProjectEntity, type: "input" | "output"): void {
    entity._asMut().setTypeProperty(type)
    this.onEntityChanged(entity, entity.firstStage)
  }

  setInserterPositions(entity: InserterProjectEntity, pickup: Position | nil, drop: Position | nil): void {
    const internal = entity._asMut()
    internal.setPickupPosition(pickup)
    internal.setDropPosition(drop)
    this.onEntityChanged(entity, entity.firstStage)
  }

  // === Notifications ===

  protected onEntityAdded(_entity: ProjectEntity): void {}
  protected onEntityDeleted(_entity: ProjectEntity, _record: DeleteRecord): void {}
  protected onEntityChanged(_entity: ProjectEntity, _fromStage: StageNumber): void {}
  protected onEntityLastStageChanged(_entity: ProjectEntity, _oldLastStage: StageNumber | nil): void {}
  protected onWiresChanged(_entity: ProjectEntity): void {}
  protected onTileChanged(_position: Position, _fromStage: StageNumber): void {}
}

function isRefusal(result: StageMoveResult): boolean {
  return result != StageMoveResult.Updated && result != StageMoveResult.NoChange
}

function getSavedWires(entity: ProjectEntity): SavedWire[] {
  const result: SavedWire[] = []
  const { wireConnections } = entity
  if (!wireConnections) return result
  for (const [, connections] of wireConnections) {
    for (const connection of connections) {
      const [otherEntity, thisId, otherId] = getDirectionalInfo(connection, entity)
      result.push([thisId, otherEntity.id, otherId])
    }
  }
  return result
}
