// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BoundingBox, LuaEntity, MapPosition } from "factorio:runtime"
import { direction_vectors, oppositedirection } from "util"
import { Prototypes } from "../constants"
import { deepCopy, isEmpty, PRecord, RegisterClass } from "../lib"
import { BBox, Position } from "../lib/geometry"
import { WorldEntityLookup } from "../project/WorldPresentation"
import { ProjectTile } from "../tiles/ProjectTile"
import { Entity, EntityIdentification, UnstagedEntityProps } from "./Entity"
import { LinkedMap2D, newLinkedMap2d, newMap2d, ReadonlyMap2D } from "./map2d"
import {
  EntityId,
  InserterProjectEntity,
  NameAndQuality,
  ProjectEntity,
  StageDiffs,
  StageNumber,
  StagePropertiesData,
  UndergroundBeltProjectEntity,
} from "./ProjectEntity"
import {
  allowOverlapDifferentDirection,
  isMovableEntity,
  isPreviewEntity,
  movableTypes,
  OnPrototypeInfoLoaded,
  PrototypeInfo,
  RotationType,
} from "./prototype-info"
import { getRegisteredProjectEntity } from "./registration"
import { normalizeStagedData } from "./staged-data-normalize"
import { getUndergroundDirection } from "./underground-belt"
import {
  DeleteRecord,
  ExcludeRecord,
  FirstStageRecord,
  foldStillApplies,
  LastStageRecord,
  SavedBridge,
  SavedWire,
  UndoRecord,
} from "./undo-record"
import { findWireConnection, getDirectionalInfo, ProjectWireConnection } from "./wire-connection"

export declare const enum StageMoveResult {
  Updated = "updated",
  NoChange = "no-change",
  CannotMovePastLastStage = "cannot-move-past-last-stage",
  CannotMoveBeforeFirstStage = "cannot-move-before-first-stage",
  IntersectsAnotherEntity = "intersects-another-entity",
  EntityIsPersistent = "entity-is-persistent",
}

export interface ContentObserver {
  onEntityAdded(entity: ProjectEntity): void
  onEntityDeleted(entity: ProjectEntity, record: DeleteRecord): void
  /** Has a record if the first stage moved, except by an undo. */
  onEntityChanged(entity: ProjectEntity, fromStage: StageNumber, record?: FirstStageRecord): void
  /** Has a record, except by an undo, or if it also changed the first stage. */
  onEntityLastStageChanged(entity: ProjectEntity, oldLastStage: StageNumber | nil, record?: LastStageRecord): void
  onWiresChanged(entity: ProjectEntity): void

  onStageDiscarded(
    stageNumber: StageNumber,
    deleted: ProjectEntity[],
    updated: ProjectEntity[],
    updatedTiles: MapPosition[],
  ): void
}

export interface ProjectContent {
  hasEntity(entity: ProjectEntity): boolean
  findById(id: EntityId): ProjectEntity | nil

  findCompatibleEntity(
    entityName: string,
    position: Position,
    direction: defines.direction | nil,
    stage: StageNumber,
  ): ProjectEntity | nil
  findCompatibleWithLuaEntity(
    entity: EntityIdentification,
    previousDirection: defines.direction | nil,
    stage: StageNumber,
  ): ProjectEntity | nil
  findEntityExact(
    entity: LuaEntity,
    position: Position,
    stage: StageNumber,
    worldEntities: WorldEntityLookup,
  ): ProjectEntity | nil

  findCompatibleFromPreview(previewEntity: LuaEntity, stage: StageNumber): ProjectEntity | nil
  findCompatibleFromPreviewOrLuaEntity(entity: LuaEntity, stage: StageNumber): ProjectEntity | nil

  /** All underground belts on the axis of `entity` up to `distance` tiles away, at any stage, including itself. */
  findUndergroundsInLine(entity: UndergroundBeltProjectEntity, distance: number): UndergroundBeltProjectEntity[]

  countNumEntities(): number
  /** A snapshot. If something in a loop over it can delete other entities, check `hasEntity`. */
  allEntities(): ProjectEntity[]

  tiles: ReadonlyMap2D<ProjectTile>
  /**
   * Will return slightly larger than actual
   */
  computeBoundingBox(): BoundingBox | nil
}

export interface MutableProjectContent extends ProjectContent {
  setObserver(observer: ContentObserver | nil): void

  /** Normalizes the entity's staged data. The entity's id must not be in use. */
  addEntity(entity: ProjectEntity): void
  /** Nil if the entity is not in the content. */
  deleteEntity(entity: ProjectEntity): DeleteRecord | nil
  /** False if refused. May notify more than once about an entity. */
  undo(record: UndoRecord): boolean

  setTile(position: Position, tile: ProjectTile): void
  deleteTile(position: Position): boolean

  changeEntityPosition(entity: ProjectEntity, position: Position): boolean
  /** Modifies all entities. Undo data from before still applies if `isAtEnd`. */
  insertStage(stageNumber: StageNumber, isAtEnd?: boolean): void
  mergeStage(stageNumber: StageNumber): void
  discardStage(stageNumber: StageNumber): void

  setEntityDirection(entity: ProjectEntity, direction: defines.direction): void

  /** Only moves the entity, and gives a record, if the result is `Updated`. */
  setEntityFirstStage(
    entity: ProjectEntity,
    stage: StageNumber,
  ): LuaMultiReturn<[result: StageMoveResult, record?: FirstStageRecord]>
  /** Only moves the last stage, and gives a record, if the result is `Updated`. */
  setEntityLastStage(
    entity: ProjectEntity,
    stage: StageNumber | nil,
  ): LuaMultiReturn<[result: StageMoveResult, record?: LastStageRecord]>

  adjustEntityValue(entity: ProjectEntity, stage: StageNumber, value: Entity): boolean
  setEntityProp<T extends Entity, K extends keyof T>(
    entity: ProjectEntity<T>,
    stage: StageNumber,
    prop: K,
    value: T[K],
  ): boolean
  applyEntityUpgrade(entity: ProjectEntity, stage: StageNumber, upgrade: NameAndQuality): boolean
  resetEntityValue(entity: ProjectEntity, stage: StageNumber): boolean
  resetEntityProp<T extends Entity, K extends keyof T>(entity: ProjectEntity<T>, stage: StageNumber, prop: K): boolean
  moveEntityValueDown(entity: ProjectEntity, stage: StageNumber): StageNumber | nil
  moveEntityPropDown<T extends Entity, K extends keyof T>(
    entity: ProjectEntity<T>,
    stage: StageNumber,
    prop: K,
  ): StageNumber | nil

  /** Replaces all staged data except the first and last stage. Takes over the given tables. */
  setStagedData(
    entity: ProjectEntity,
    firstValue: Entity,
    stageDiffs: StageDiffs | nil,
    stageProperties: StagePropertiesData | nil,
  ): void

  setEntityUnstagedValue(entity: ProjectEntity, stage: StageNumber, value: UnstagedEntityProps | nil): boolean
  clearEntityUnstagedValues(entity: ProjectEntity): void

  /** Nil if nothing changed, or if the entity is not in that stage. */
  setEntityExcludedFromBlueprints(entity: ProjectEntity, stage: StageNumber, excluded: boolean): ExcludeRecord | nil

  addWireConnection(connection: ProjectWireConnection): void
  removeWireConnection(connection: ProjectWireConnection): void

  setTypeProperty(entity: UndergroundBeltProjectEntity, type: "input" | "output"): void
  setInserterPositions(entity: InserterProjectEntity, pickup: Position | nil, drop: Position | nil): void
}

let nameToType: PrototypeInfo["nameToType"]
let nameToCategory: PrototypeInfo["nameToCategory"]
let pasteCompatibleRotations: PrototypeInfo["rotationTypes"]
OnPrototypeInfoLoaded.addListener((i) => {
  ;({ nameToType, nameToCategory, rotationTypes: pasteCompatibleRotations } = i)
})

/** Random, as a deletion tag can come from another save, in a blueprint. */
export function newEpoch(): number {
  return math.random(2 ** 31 - 1)
}

@RegisterClass("EntityMap")
class ProjectContentImpl implements MutableProjectContent {
  readonly byPosition: LinkedMap2D<ProjectEntity> = newLinkedMap2d()
  byId = new LuaMap<EntityId, ProjectEntity>()
  /** Changes whenever stage numbers change, so that undo data from before is not applied. */
  epoch = newEpoch()
  private observer: ContentObserver | nil

  tiles = newMap2d<ProjectTile>()

  setObserver(observer: ContentObserver | nil): void {
    this.observer = observer
  }

  hasEntity(entity: ProjectEntity): boolean {
    return this.byId.get(entity.id) == entity
  }
  findById(id: EntityId): ProjectEntity | nil {
    return this.byId.get(id)
  }

  findCompatibleEntity(
    entityName: string,
    position: Position,
    direction: defines.direction | nil,
    stage: StageNumber,
  ): ProjectEntity | nil {
    const { x, y } = position
    let cur = this.byPosition.get(x, y)
    if (!cur) return
    const category = nameToCategory.get(entityName)

    let candidate: ProjectEntity | nil = nil
    // out of possible candidates, find one with the smallest firstStage

    while (cur != nil) {
      const name = cur.firstValue.name
      if (
        (direction == nil || direction == cur.direction) &&
        (cur.lastStage == nil || cur.lastStage >= stage) &&
        (name == entityName || (category && nameToCategory.get(name) == category)) &&
        (candidate == nil || cur.firstStage < candidate.firstStage)
      ) {
        candidate = cur
      }
      cur = cur._next
    }
    return candidate
  }
  findCompatibleWithLuaEntity(
    entity: EntityIdentification,
    previousDirection: defines.direction | nil,
    stage: StageNumber,
  ): ProjectEntity | nil {
    const type = entity.type
    if (type == "underground-belt") {
      const found = this.findCompatibleEntity(type, entity.position, nil, stage)
      if (
        found &&
        getUndergroundDirection(found.direction, (found as UndergroundBeltProjectEntity).firstValue.type) ==
          getUndergroundDirection(entity.direction, entity.belt_to_ground_type)
      )
        return found
      return nil
    }
    if (movableTypes.has(type)) {
      if (entity.object_name == "LuaEntity") {
        const registered = getRegisteredProjectEntity(entity as LuaEntity)
        if (registered && this.hasEntity(registered)) return registered
      }
      return nil
    }
    // now, worldDirection == savedDirection
    const name = entity.name
    const pasteRotatableType = pasteCompatibleRotations.get(name)
    if (pasteRotatableType == nil) {
      return this.findCompatibleEntity(name, entity.position, previousDirection ?? entity.direction, stage)
    }
    if (pasteRotatableType == RotationType.AnyDirection) {
      return this.findCompatibleEntity(name, entity.position, nil, stage)
    }
    if (pasteRotatableType == RotationType.Flippable) {
      const direction = previousDirection ?? entity.direction
      const position = entity.position
      if (direction % 4 == 2) {
        // if diagonal, we _do_ care about the direction
        return this.findCompatibleEntity(name, position, direction, stage)
      }
      return (
        this.findCompatibleEntity(name, position, direction, stage) ??
        this.findCompatibleEntity(name, position, oppositedirection(direction), stage)
      )
    }
  }

  private findCompatibleWithExistingEntity(entity: ProjectEntity, stage: StageNumber): ProjectEntity | nil {
    const name = entity.firstValue.name
    return this.findCompatibleWithLuaEntity(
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

  findCompatibleFromPreview(previewEntity: LuaEntity, stage: StageNumber): ProjectEntity | nil {
    const actualName = previewEntity.name.substring(Prototypes.PreviewEntityPrefix.length)
    const direction = isMovableEntity(actualName) ? 0 : previewEntity.direction
    return this.findCompatibleEntity(actualName, previewEntity.position, direction, stage)
  }

  findCompatibleFromPreviewOrLuaEntity(entity: LuaEntity, stage: StageNumber): ProjectEntity | nil {
    if (isPreviewEntity(entity)) {
      return this.findCompatibleFromPreview(entity, stage)
    }
    return this.findCompatibleWithLuaEntity(entity, nil, stage)
  }

  findEntityExact(
    entity: LuaEntity,
    position: Position,
    stage: StageNumber,
    worldEntities: WorldEntityLookup,
  ): ProjectEntity | nil {
    let cur = this.byPosition.get(position.x, position.y)
    while (cur != nil) {
      if (worldEntities.getWorldOrPreviewEntity(cur, stage) == entity) return cur
      cur = cur._next
    }
    return nil
  }

  findUndergroundsInLine(entity: UndergroundBeltProjectEntity, distance: number): UndergroundBeltProjectEntity[] {
    const { x, y } = entity.position
    const [dx, dy] = direction_vectors[entity.direction]
    const axis = entity.direction % defines.direction.south
    const result: UndergroundBeltProjectEntity[] = []
    for (const i of $range(-distance, distance)) {
      let cur = this.byPosition.get(x + i * dx, y + i * dy)
      while (cur != nil) {
        if (cur.isUndergroundBelt() && cur.direction % defines.direction.south == axis) result.push(cur)
        cur = cur._next
      }
    }
    return result
  }

  countNumEntities(): number {
    return table_size(this.byId)
  }
  allEntities(): ProjectEntity[] {
    const result: ProjectEntity[] = []
    for (const [, entity] of this.byId) result.push(entity)
    return result
  }

  computeBoundingBox(): BoundingBox | nil {
    if (this.byId.isEmpty() && isEmpty(this.tiles)) return nil
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity
    for (const [, entity] of this.byId) {
      const { x, y } = entity.position
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
    for (const [x, row] of pairs<PRecord<number, PRecord<number, ProjectTile>>>(this.tiles)) {
      for (const [y] of pairs(row)) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
    return BBox.expand(BBox.coords(minX, minY, maxX, maxY), 20)
  }

  addEntity(entity: ProjectEntity): void {
    const { byId } = this
    assert(!byId.has(entity.id), "The entity's id is in use")
    normalizeStagedData(entity._asMut())
    byId.set(entity.id, entity)
    const { x, y } = entity.position
    this.byPosition.add(x, y, entity)

    this.observer?.onEntityAdded(entity)
  }

  deleteEntity(entity: ProjectEntity): DeleteRecord | nil {
    if (!this.hasEntity(entity)) return nil
    this.byId.delete(entity.id)
    const { x, y } = entity.position
    this.byPosition.delete(x, y, entity)

    const record: DeleteRecord = { kind: "delete", epoch: this.epoch, entity, wires: getSavedWires(entity) }
    entity._asMut().removeAllWireConnections()
    this.observer?.onEntityDeleted(entity, record)
    return record
  }

  undo(record: UndoRecord): boolean {
    if (record.epoch != this.epoch) return false
    switch (record.kind) {
      case "first-stage":
        return this.undoFirstStageMove(record)
      case "last-stage":
        return this.undoLastStageMove(record)
      case "delete":
        return this.undoDelete(record)
      case "exclude":
        return this.undoExclude(record)
    }
  }

  private undoFirstStageMove({ entity: id, oldStage, newStage, fold, bridges }: FirstStageRecord): boolean {
    const entity = this.byId.get(id)
    if (!entity || isRefusal(this.checkFirstStageMove(entity, oldStage))) return false

    const foldToRestore = entity.firstStage == newStage && fold && foldStillApplies(entity, fold) ? fold : nil
    if (entity.firstStage != oldStage) this.moveFirstStage(entity, oldStage, true)
    this.removeBridges(bridges)
    if (foldToRestore) {
      entity._asMut().restoreFold(deepCopy(foldToRestore))
      this.observer?.onEntityChanged(entity, oldStage)
    }
    return true
  }

  private undoLastStageMove({ entity: id, oldLastStage, newLastStage, dropped, bridges }: LastStageRecord): boolean {
    const entity = this.byId.get(id)
    if (!entity || isRefusal(this.checkLastStageMove(entity, oldLastStage))) return false

    const droppedToRestore = entity.lastStage == newLastStage ? dropped : nil
    if (entity.lastStage != oldLastStage) this.moveLastStage(entity, oldLastStage, true)
    this.removeBridges(bridges)
    if (droppedToRestore) {
      entity._asMut().restoreDroppedData(deepCopy(droppedToRestore))
      this.observer?.onEntityChanged(entity, newLastStage! + 1)
    }
    return true
  }

  private undoDelete({ entity, wires, bridges }: DeleteRecord): boolean {
    // The id is in use if the entity was already restored, from another copy of the same deletion tag.
    if (this.byId.has(entity.id) || this.isPositionTaken(entity)) return false

    this.addEntity(entity)
    for (const [fromId, otherEntityId, toId] of wires) {
      const toEntity = this.byId.get(otherEntityId)
      if (toEntity) this.addWireConnection({ fromEntity: entity, fromId, toEntity, toId })
    }
    this.removeBridges(bridges)
    return true
  }

  private removeBridges(bridges: readonly SavedBridge[] | nil): void {
    if (!bridges) return
    for (const [id, fromId, otherId, toId] of bridges) {
      const fromEntity = this.byId.get(id)
      const toEntity = this.byId.get(otherId)
      const connection = fromEntity && toEntity && findWireConnection(fromEntity, fromId, toEntity, toId)
      if (connection) this.removeWireConnection(connection)
    }
  }

  private undoExclude({ entity: id, stage, wasExcluded }: ExcludeRecord): boolean {
    const entity = this.byId.get(id)
    if (!entity || !entity.isInStage(stage)) return false
    this.setEntityExcludedFromBlueprints(entity, stage, wasExcluded)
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
      : this.findCompatibleEntity(entity.firstValue.name, entity.position, nil, stage)
  }

  setTile(position: Position, tile: ProjectTile): void {
    const { x, y } = position
    this.tiles.set(x, y, tile)
  }

  deleteTile(position: Position): boolean {
    const { x, y } = position
    const tile = this.tiles[x]?.[y]
    if (!tile) return false
    this.tiles.delete(x, y)
    return true
  }

  changeEntityPosition(entity: ProjectEntity, position: Position): boolean {
    if (!this.hasEntity(entity)) return false
    const { x, y } = entity.position
    const { x: newX, y: newY } = position
    if (x == newX && y == newY) return false
    const { byPosition } = this
    byPosition.delete(x, y, entity)
    entity._asMut().position = position
    byPosition.add(newX, newY, entity)
    this.observer?.onEntityChanged(entity, entity.firstStage)
    return true
  }

  insertStage(stageNumber: StageNumber, isAtEnd?: boolean): void {
    if (!isAtEnd) this.epoch = newEpoch()
    for (const [, entity] of this.byId) {
      entity._asMut().insertStage(stageNumber)
    }
    for (const [, r] of pairs<PRecord<number, PRecord<number, ProjectTile>>>(this.tiles)) {
      for (const [, tile] of pairs(r)) {
        tile.insertStage(stageNumber)
      }
    }
  }
  mergeStage(stageNumber: StageNumber): void {
    this.epoch = newEpoch()
    for (const [, entity] of this.byId) {
      entity._asMut().mergeStage(stageNumber)
    }
    for (const [, r] of pairs<PRecord<number, PRecord<number, ProjectTile>>>(this.tiles)) {
      for (const [, tile] of pairs(r)) {
        tile.mergeStage(stageNumber)
      }
    }
  }

  discardStage(stageNumber: StageNumber): void {
    this.epoch = newEpoch()
    const deleted: ProjectEntity[] = []
    const updated: ProjectEntity[] = []
    const updatedTiles: MapPosition[] = []
    for (const [, entity] of this.byId) {
      if (entity.firstStage == stageNumber && !entity.isPersistent()) {
        deleted.push(entity)
      } else {
        if (entity._asMut().discardStage(stageNumber)) {
          updated.push(entity)
        }
      }
    }
    // Afterwards, as this updates the world, which needs the new stage numbers of the other entities.
    for (const entity of deleted) this.deleteEntity(entity)

    const tilesToRemove: Array<{ x: number; y: number }> = []
    for (const [x, r] of pairs<PRecord<number, PRecord<number, ProjectTile>>>(this.tiles)) {
      for (const [y, tile] of pairs(r)) {
        const hasChanges = tile.discardStage(stageNumber)
        if (hasChanges) {
          const position = { x, y }
          if (tile.isEmpty()) {
            tilesToRemove.push(position)
          }
          updatedTiles.push(position)
        }
      }
    }
    for (const pos of tilesToRemove) {
      this.deleteTile(pos)
    }
    this.observer?.onStageDiscarded(stageNumber, deleted, updated, updatedTiles)
  }

  setEntityDirection(entity: ProjectEntity, direction: defines.direction): void {
    entity._asMut().direction = direction
    this.observer?.onEntityChanged(entity, entity.firstStage)
  }

  setEntityFirstStage(
    entity: ProjectEntity,
    stage: StageNumber,
  ): LuaMultiReturn<[result: StageMoveResult, record?: FirstStageRecord]> {
    const result = this.checkFirstStageMove(entity, stage)
    if (result != StageMoveResult.Updated) return $multi(result)
    return $multi(result, this.moveFirstStage(entity, stage, false))
  }

  private moveFirstStage(entity: ProjectEntity, stage: StageNumber, isUndo: boolean): FirstStageRecord {
    const oldFirstStage = entity.firstStage
    const oldLastStage = entity.lastStage
    const fold = entity._asMut().setFirstStage(stage)
    const record: FirstStageRecord = {
      kind: "first-stage",
      epoch: this.epoch,
      entity: entity.id,
      oldStage: oldFirstStage,
      newStage: stage,
      fold,
    }
    this.observer?.onEntityChanged(entity, math.min(stage, oldFirstStage), isUndo ? nil : record)
    if (entity.lastStage != oldLastStage) {
      this.observer?.onEntityLastStageChanged(entity, oldLastStage)
    }
    return record
  }

  setEntityLastStage(
    entity: ProjectEntity,
    stage: StageNumber | nil,
  ): LuaMultiReturn<[result: StageMoveResult, record?: LastStageRecord]> {
    const result = this.checkLastStageMove(entity, stage)
    if (result != StageMoveResult.Updated) return $multi(result)
    return $multi(result, this.moveLastStage(entity, stage, false))
  }

  private moveLastStage(entity: ProjectEntity, stage: StageNumber | nil, isUndo: boolean): LastStageRecord {
    const oldLastStage = entity.lastStage
    const dropped = entity._asMut().setLastStage(stage)
    const record: LastStageRecord = {
      kind: "last-stage",
      epoch: this.epoch,
      entity: entity.id,
      oldLastStage,
      newLastStage: stage,
      dropped,
    }
    this.observer?.onEntityLastStageChanged(entity, oldLastStage, isUndo ? nil : record)
    return record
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
    if (changed) this.observer?.onEntityChanged(entity, stage)
    return changed
  }

  setEntityProp<T extends Entity, K extends keyof T>(
    entity: ProjectEntity<T>,
    stage: StageNumber,
    prop: K,
    value: T[K],
  ): boolean {
    const changed = entity._asMut().setPropAtStage(stage, prop, value)
    if (changed) this.observer?.onEntityChanged(entity, stage)
    return changed
  }

  applyEntityUpgrade(entity: ProjectEntity, stage: StageNumber, upgrade: NameAndQuality): boolean {
    const changed = entity._asMut().applyUpgradeAtStage(stage, upgrade)
    if (changed) this.observer?.onEntityChanged(entity, stage)
    return changed
  }

  resetEntityValue(entity: ProjectEntity, stage: StageNumber): boolean {
    const changed = entity._asMut().resetValue(stage)
    if (changed) this.observer?.onEntityChanged(entity, stage)
    return changed
  }

  resetEntityProp<T extends Entity, K extends keyof T>(entity: ProjectEntity<T>, stage: StageNumber, prop: K): boolean {
    const changed = entity._asMut().resetProp(stage, prop)
    if (changed) this.observer?.onEntityChanged(entity, stage)
    return changed
  }

  moveEntityValueDown(entity: ProjectEntity, stage: StageNumber): StageNumber | nil {
    const result = entity._asMut().moveValueDown(stage)
    if (result != nil) this.observer?.onEntityChanged(entity, result)
    return result
  }

  moveEntityPropDown<T extends Entity, K extends keyof T>(
    entity: ProjectEntity<T>,
    stage: StageNumber,
    prop: K,
  ): StageNumber | nil {
    const result = entity._asMut().movePropDown(stage, prop)
    if (result != nil) this.observer?.onEntityChanged(entity, result)
    return result
  }

  setStagedData(
    entity: ProjectEntity,
    firstValue: Entity,
    stageDiffs: StageDiffs | nil,
    stageProperties: StagePropertiesData | nil,
  ): void {
    entity._asMut().setStagedData(firstValue, stageDiffs, stageProperties)
    this.observer?.onEntityChanged(entity, entity.firstStage)
  }

  setEntityUnstagedValue(entity: ProjectEntity, stage: StageNumber, value: UnstagedEntityProps | nil): boolean {
    const changed = entity._asMut().setUnstagedValue(stage, value)
    if (changed) this.observer?.onEntityChanged(entity, stage)
    return changed
  }

  clearEntityUnstagedValues(entity: ProjectEntity): void {
    entity._asMut().clearPropertyInAllStages("unstagedValue")
    this.observer?.onEntityChanged(entity, entity.firstStage)
  }

  setEntityExcludedFromBlueprints(entity: ProjectEntity, stage: StageNumber, excluded: boolean): ExcludeRecord | nil {
    if (!entity.isInStage(stage)) return nil
    const changed = entity._asMut().setExcludedFromBlueprints(stage, excluded)
    if (!changed) return nil
    this.observer?.onEntityChanged(entity, stage)
    return { kind: "exclude", epoch: this.epoch, entity: entity.id, stage, wasExcluded: !excluded }
  }

  addWireConnection(connection: ProjectWireConnection): void {
    connection.fromEntity._asMut().addOneWayWireConnection(connection)
    connection.toEntity._asMut().addOneWayWireConnection(connection)
    this.observer?.onWiresChanged(connection.fromEntity)
    this.observer?.onWiresChanged(connection.toEntity)
  }

  removeWireConnection(connection: ProjectWireConnection): void {
    connection.fromEntity._asMut().removeOneWayWireConnection(connection)
    connection.toEntity._asMut().removeOneWayWireConnection(connection)
    this.observer?.onWiresChanged(connection.fromEntity)
    this.observer?.onWiresChanged(connection.toEntity)
  }

  setTypeProperty(entity: UndergroundBeltProjectEntity, type: "input" | "output"): void {
    entity._asMut().setTypeProperty(type)
    this.observer?.onEntityChanged(entity, entity.firstStage)
  }

  setInserterPositions(entity: InserterProjectEntity, pickup: Position | nil, drop: Position | nil): void {
    const internal = entity._asMut()
    internal.setPickupPosition(pickup)
    internal.setDropPosition(drop)
    this.observer?.onEntityChanged(entity, entity.firstStage)
  }

  __tostring(): string {
    return `ProjectContent(${this.countNumEntities()} entities)`
  }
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

export function _assertCorrect(content: ProjectContent): void {
  assume<ProjectContentImpl>(content)
  for (const [id, entity] of content.byId) {
    assert(entity.id == id)
    assert(!entity.lastStage || entity.firstStage <= entity.lastStage, "The last stage is before the first stage")
    assert(!normalizeStagedData(entity._asMut()), "The staged data was not normalized")
    const points = entity.wireConnections
    if (points) {
      for (const [otherEntity, connections] of points) {
        assert(content.hasEntity(otherEntity))
        for (const connection of connections) {
          assert(otherEntity.wireConnections?.get(entity)?.has(connection))
        }
      }
    }
  }
}

export function newProjectContent(): MutableProjectContent {
  return new ProjectContentImpl()
}
