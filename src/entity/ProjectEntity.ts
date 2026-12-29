// Copyright (c) 2022-2025 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { EntityType } from "factorio:prototype"
import { LuaEntity, RealOrientation } from "factorio:runtime"
import {
  deepCompare,
  deepCopy,
  isEmpty,
  Mutable,
  PRecord,
  PRRecord,
  RegisterClass,
  shiftNumberKeysDown,
  shiftNumberKeysUp,
} from "../lib"
import { Position } from "../lib/geometry"
import { fromDiffValue, toDiffValue } from "../utils/diff-value"
import {
  Entity,
  InserterEntity,
  LoaderEntity,
  MovableEntity,
  TrainEntity,
  UndergroundBeltEntity,
  UnstagedEntityProps,
} from "./Entity"
import {
  isMovableEntity,
  isPersistentEntity,
  isTrainEntity,
  OnPrototypeInfoLoaded,
  PrototypeInfo,
} from "./prototype-info"
import { applyDiffToEntity, getEntityDiff, StageDiff, StageDiffInternal } from "./stage-diff"
import { normalizeStagedData } from "./staged-data-normalize"
import { BaseStagedValue, copyStages, ReadonlyStagedValue, StagedValue } from "./StagedValue"
import type { DroppedData, Fold } from "./undo-record"
import { getDirectionalInfo, ProjectWireConnection, wireConnectionEquals } from "./wire-connection"
import floor = math.floor

let nameToType: PrototypeInfo["nameToType"]
let excludedNames: PrototypeInfo["excludedNames"]
OnPrototypeInfoLoaded.addListener((info) => {
  nameToType = info.nameToType
  excludedNames = info.excludedNames
})

/** 1 indexed */
export type StageNumber = number

export type EntityId = number & {
  _entityId: never
}

export type WireConnections = ReadonlyLuaMap<ProjectEntity, LuaSet<ProjectWireConnection>>

export interface NameAndQuality {
  name: string
  quality?: string
}

export function getNameAndQuality(name: string, quality?: string): NameAndQuality {
  if (quality == "normal") quality = nil
  return { name, quality }
}

export interface StageCount {
  stageCount(): StageNumber
}

/**
 * All the data about one entity in a project, across all stages.
 * Read-only public interface.
 */
export interface ProjectEntity<out T extends Entity = Entity> extends ReadonlyStagedValue<T, StageDiff<T>> {
  /** Unique within a save, and kept after the entity is deleted. Only an entity made again from a deletion tag reuses one. */
  readonly id: EntityId
  readonly position: Position
  readonly direction: defines.direction
  readonly wireConnections?: WireConnections

  isUndergroundBelt(): this is UndergroundBeltProjectEntity
  isInserter(): this is InserterProjectEntity
  getType(): EntityType | nil
  isMovable(): this is MovableProjectEntity
  isPersistent(): boolean
  getPreviewDirection(): defines.direction

  // values and diffs
  getFirstStageDiffForProp<K extends keyof T>(prop: K): LuaMultiReturn<[] | [StageNumber | nil, T[K]]>
  getUnstagedValue(stage: StageNumber): UnstagedEntityProps | nil

  // first/last stage
  getPropAtStage<K extends keyof T>(stage: StageNumber, prop: K): LuaMultiReturn<[T[K], StageNumber]>
  getUpgradeAtStage(stage: StageNumber): NameAndQuality

  lastStageWith(stageCount: StageCount): StageNumber

  // properties
  isExcludedFromBlueprints(stage: StageNumber): boolean

  getProperty<T extends keyof StageProperties>(key: T, stage: StageNumber): StageProperties[T] | nil
  getPropertyAllStages<T extends keyof StageProperties>(key: T): Record<StageNumber, StageProperties[T]> | nil
  propertySetInAnyStage(key: keyof StageProperties): boolean

  // internal
  _asMut(): InternalProjectEntity<T>
  /** Linked list for Map2D */
  _next: ProjectEntity | nil
}

/**
 * Internal mutable interface for ProjectEntity.
 * Used by MutableProjectContent and entity-internal code.
 */
export interface InternalProjectEntity<T extends Entity = Entity>
  extends ProjectEntity<T>, StagedValue<T, StageDiff<T>> {
  position: Position
  direction: defines.direction
  // Writable for `normalizeStagedData`.
  stageDiffs?: StageDiffs<T>
  stageProperties?: StagePropertiesData

  // values and diffs
  adjustValueAtStage(stage: StageNumber, value: T): boolean
  setPropAtStage<K extends keyof T>(stage: StageNumber, prop: K, value: T[K]): boolean
  applyUpgradeAtStage(stage: StageNumber, newValue: NameAndQuality): boolean
  resetValue(stage: StageNumber): boolean
  resetProp<K extends keyof T>(stage: StageNumber, prop: K): boolean
  moveValueDown(stage: StageNumber): StageNumber | nil
  movePropDown<K extends keyof T>(stage: StageNumber, prop: K): StageNumber | nil
  _applyDiffAtStage(stage: StageNumber, diff: StageDiffInternal<T>): void

  setTypeProperty(this: UndergroundBeltProjectEntity, direction: "input" | "output"): void
  setDropPosition(this: InserterProjectEntity, position: Position | nil): void
  setPickupPosition(this: InserterProjectEntity, position: Position | nil): void

  /** Replaces all staged data except the first and last stage. Takes over the given tables. */
  setStagedData(firstValue: T, stageDiffs: StageDiffs<T> | nil, stageProperties: StagePropertiesData | nil): void

  // first/last stage
  setFirstStage(stage: StageNumber): Fold<StageDiff<T>> | nil
  /** Takes over the fold's tables. The first stage should already be moved back. */
  restoreFold(fold: Fold<StageDiff<T>>): void
  setLastStage(stage: StageNumber | nil): DroppedData<StageDiff<T>> | nil
  /** Takes over the dropped tables. The last stage should already be moved back. */
  restoreDroppedData(dropped: DroppedData<StageDiff<T>>): void

  // properties
  setProperty<T extends keyof StageProperties>(key: T, stage: StageNumber, value: StageProperties[T] | nil): boolean
  clearPropertyInAllStages<T extends keyof StageProperties>(key: T): void

  setUnstagedValue(stage: StageNumber, value: UnstagedEntityProps | nil): boolean
  setExcludedFromBlueprints(stage: StageNumber, excluded: boolean): boolean

  // wires
  addOneWayWireConnection(connection: ProjectWireConnection): boolean
  removeOneWayWireConnection(connection: ProjectWireConnection): void
  /** Removes all wires, from both ends. */
  removeAllWireConnections(): void
}

export type StageDiffs<E extends Entity = Entity> = PRRecord<StageNumber, StageDiff<E>>
export type StageDiffsInternal<E extends Entity = Entity> = PRRecord<StageNumber, StageDiffInternal<E>>

export interface StageProperties {
  unstagedValue?: UnstagedEntityProps
  excludedFromBlueprints?: true
}

type StagePropertyValue = StageProperties[keyof StageProperties]

export type StagePropertiesData = {
  [P in keyof StageProperties]?: PRecord<StageNumber, StageProperties[P]>
}

export type UndergroundBeltProjectEntity = ProjectEntity<UndergroundBeltEntity>
export type InternalUndergroundBeltProjectEntity = InternalProjectEntity<UndergroundBeltEntity>
export type LoaderProjectEntity = ProjectEntity<LoaderEntity>
export type InserterProjectEntity = ProjectEntity<InserterEntity>
export type InternalInserterProjectEntity = InternalProjectEntity<InserterEntity>
export type MovableProjectEntity = ProjectEntity<MovableEntity>
export type TrainProjectEntity = ProjectEntity<TrainEntity>

export function orientationToDirection(orientation: RealOrientation | nil): defines.direction {
  if (orientation == nil) return 0
  return floor(orientation * 16 + 0.5) % 16
}

declare const storage: {
  nextEntityId?: EntityId
}

function takeNewEntityId(): EntityId {
  const id = storage.nextEntityId ?? (1 as EntityId)
  storage.nextEntityId = (id + 1) as EntityId
  return id
}

/** The id can be from another save, such as a later save of the same game, so it may not have been taken yet. */
function reuseEntityId(id: EntityId): EntityId {
  storage.nextEntityId = math.max(storage.nextEntityId ?? 1, id + 1) as EntityId
  return id
}

// kinda messy
// 4 years ago me was only so kind
@RegisterClass("AssemblyEntity")
class ProjectEntityImpl<T extends Entity = Entity>
  extends BaseStagedValue<T, StageDiff<T>>
  implements InternalProjectEntity<T>
{
  readonly id: EntityId
  position: Position
  direction: defines.direction

  wireConnections?: LuaMap<ProjectEntity, LuaSet<ProjectWireConnection>>

  _next: ProjectEntityImpl<T> | nil

  stageProperties?: StagePropertiesData

  constructor(firstStage: StageNumber, firstValue: T, position: Position, direction: defines.direction, id?: EntityId) {
    super(firstStage, firstValue)
    this.id = id != nil ? reuseEntityId(id) : takeNewEntityId()
    this.position = position
    this.direction = direction
    if (this.oneStageOnly()) {
      this.lastStage = firstStage
    }
  }

  _asMut(): InternalProjectEntity<T> {
    return this
  }

  lastStageWith(stageCount: StageCount): StageNumber {
    const numStages = stageCount.stageCount()
    return this.lastStage != nil ? math.min(this.lastStage, numStages) : numStages
  }

  getPreviewDirection(): defines.direction {
    if (this.isMovable()) {
      return orientationToDirection((this.firstValue as MovableEntity).orientation)
    }
    return this.direction
  }

  isUndergroundBelt(): this is UndergroundBeltProjectEntity {
    return nameToType.get(this.firstValue.name) == "underground-belt"
  }
  isInserter(): this is InserterProjectEntity {
    return nameToType.get(this.firstValue.name) == "inserter"
  }
  isMovable(): this is MovableProjectEntity {
    return isMovableEntity(this.firstValue.name)
  }
  isPersistent(): boolean {
    return isPersistentEntity(this.firstValue.name)
  }
  isTrain(): this is TrainProjectEntity {
    return isTrainEntity(this.firstValue.name)
  }
  getType(): EntityType | nil {
    return nameToType.get(this.firstValue.name)
  }
  override oneStageOnly(): boolean {
    return this.isMovable()
  }

  addOneWayWireConnection(connection: ProjectWireConnection): boolean {
    const [toEntity] = getDirectionalInfo(connection, this)
    let connections = this.wireConnections
    if (connections) {
      const existingConnections = connections.get(toEntity)
      if (existingConnections)
        for (const existingConnection of existingConnections) {
          if (wireConnectionEquals(existingConnection, connection)) return false
        }
    }
    connections ??= this.wireConnections = new LuaMap()
    const existingConnections = connections.get(toEntity)
    if (existingConnections) existingConnections.add(connection)
    else connections.set(toEntity, newLuaSet(connection))
    return true
  }
  removeOneWayWireConnection(connection: ProjectWireConnection): void {
    const [toEntity] = getDirectionalInfo(connection, this)
    const connections = this.wireConnections
    if (!connections) return
    const existingConnections = connections.get(toEntity)
    if (!existingConnections) return
    existingConnections.delete(connection)
    if (existingConnections.isEmpty()) {
      connections.delete(toEntity)
      if (connections.isEmpty()) delete this.wireConnections
    }
  }

  removeAllWireConnections(): void {
    const { wireConnections } = this
    if (!wireConnections) return
    delete this.wireConnections
    for (const [otherEntity, connections] of wireConnections) {
      for (const connection of connections) {
        otherEntity._asMut().removeOneWayWireConnection(connection)
      }
    }
  }

  protected override normalize(): boolean {
    return normalizeStagedData(this)
  }

  setStagedData(firstValue: T, stageDiffs: StageDiffs<T> | nil, stageProperties: StagePropertiesData | nil): void {
    this.firstValue = firstValue
    this.stageDiffs = stageDiffs
    this.stageProperties = stageProperties
    this.normalize()
  }

  setTypeProperty(this: ProjectEntityImpl<UndergroundBeltEntity>, direction: "input" | "output"): void {
    // assume compiler asserts this is correct
    this.firstValue.type = direction
    this.normalize()
  }

  setDropPosition(this: ProjectEntityImpl<InserterEntity>, position: Position | nil): void {
    this.firstValue.drop_position = position
    this.normalize()
  }
  setPickupPosition(this: ProjectEntityImpl<InserterEntity>, position: Position | nil): void {
    this.firstValue.pickup_position = position
    this.normalize()
  }
  private getStageDiffProp<K extends keyof T>(
    stage: StageNumber,
    prop: K,
  ): LuaMultiReturn<[found: boolean, value?: T[K]]> {
    const { stageDiffs } = this
    if (!stageDiffs) return $multi(false)
    const stageDiff = stageDiffs[stage]
    if (!stageDiff) return $multi(false)
    const val = stageDiff[prop]
    if (val == nil) return $multi(false)
    return $multi(true, fromDiffValue<T[K]>(val))
  }

  getFirstStageDiffForProp<K extends keyof T>(prop: K): LuaMultiReturn<[] | [StageNumber, T[K]]> {
    const stageDiffs = this.stageDiffs
    if (stageDiffs) {
      for (const [stage, diff] of pairs(stageDiffs)) {
        const value = diff[prop]
        if (value != nil) return $multi(stage, fromDiffValue<T[K]>(value))
      }
    }
    return $multi()
  }

  _applyDiffAtStage(stage: StageNumber, diff: StageDiffInternal<T>): void {
    assert(this.isInStage(stage))
    if (stage == this.firstStage) {
      applyDiffToEntity(this.firstValue, diff)
    } else {
      const stageDiffs = (this.stageDiffs ??= {})
      stageDiffs[stage] = { ...stageDiffs[stage], ...diff }
    }
    this.normalize()
  }

  getPropAtStage<K extends keyof T>(stage: StageNumber, prop: K): LuaMultiReturn<[T[K], StageNumber]> {
    let value: T[K] = this.firstValue[prop]
    let resultStage = this.firstStage
    const { stageDiffs } = this
    if (stage <= resultStage || !stageDiffs) return $multi(value, resultStage)
    for (const [changedStage, diff] of pairs(stageDiffs)) {
      if (changedStage > stage) break
      const propDiff = diff[prop]
      if (propDiff != nil) {
        resultStage = changedStage
        value = fromDiffValue<T[K]>(propDiff)
      }
    }
    return $multi(value, resultStage)
  }
  getUpgradeAtStage(stage: StageNumber): NameAndQuality {
    const [name] = this.getPropAtStage(stage, "name")
    let [quality] = this.getPropAtStage(stage, "quality")
    if (quality == "normal") quality = nil
    return { name, quality }
  }

  declare applyDiff: <T extends Entity>(this: void, value: T, diff: StageDiff<T>) => Mutable<T>

  protected override getFirstValueReverseDiff(stageDiffs: StageDiffs<T>): StageDiff<T> {
    const { firstValue } = this
    const result: Partial<Mutable<StageDiff<T>>> = {}
    for (const [, diff] of pairs(stageDiffs)) {
      for (const [key] of pairs(diff)) result[key] = deepCopy(toDiffValue(firstValue[key]))
    }
    return result
  }

  protected override getFold(newFirstStage: StageNumber): Fold<StageDiff<T>> | nil {
    const fold = super.getFold(newFirstStage)
    // A vehicle has all its properties at the stage it leaves, which can also be above the new one.
    const lastLostStage = this.oneStageOnly() ? this.firstStage : newFirstStage - 1
    const stageProperties = this.copyStageProperties(1, lastLostStage)
    if (!stageProperties) return fold
    return { firstValue: fold?.firstValue ?? {}, stageDiffs: fold?.stageDiffs ?? {}, stageProperties }
  }

  protected override getDroppedData(newLastStage: StageNumber): DroppedData<StageDiff<T>> | nil {
    const dropped = super.getDroppedData(newLastStage)
    const stageProperties = this.copyStageProperties(newLastStage + 1, math.huge)
    if (!stageProperties) return dropped
    return { stageDiffs: dropped?.stageDiffs, stageProperties }
  }

  restoreFold(fold: Fold<StageDiff<T>>): void {
    applyDiffToEntity(this.firstValue, fold.firstValue)
    this.putBack(fold)
  }

  restoreDroppedData(dropped: DroppedData<StageDiff<T>>): void {
    this.putBack(dropped)
  }

  private putBack({ stageDiffs, stageProperties }: DroppedData<StageDiff<T>>): void {
    if (stageDiffs) this.stageDiffs = { ...this.stageDiffs, ...stageDiffs }
    if (stageProperties) this.putBackStageProperties(stageProperties)
    this.normalize()
  }

  private putBackStageProperties(stageProperties: StagePropertiesData): void {
    const allProperties: PRecord<
      keyof StageProperties,
      PRecord<StageNumber, StagePropertyValue>
    > = (this.stageProperties ??= {})
    for (const [key, byStage] of pairs(stageProperties)) {
      allProperties[key] = { ...allProperties[key], ...byStage }
    }
  }

  private copyStageProperties(from: StageNumber, to: StageNumber): StagePropertiesData | nil {
    const { stageProperties } = this
    if (!stageProperties) return nil
    const result: PRecord<keyof StageProperties, PRecord<StageNumber, StagePropertyValue>> = {}
    for (const [key, byStage] of pairs(stageProperties)) {
      result[key] = copyStages<StagePropertyValue>(byStage, from, to)
    }
    return isEmpty(result) ? nil : (result as StagePropertiesData)
  }

  adjustValueAtStage(stage: StageNumber, value: T): boolean {
    const { firstStage } = this
    assert(stage >= firstStage, "stage must be >= first stage")

    if (stage == this.firstStage) return this.setValueAtFirstStage(value)

    const valueAtPreviousStage = assert(this.getValueAtStage(stage - 1))
    return this.setStageDiff(stage, getEntityDiff(valueAtPreviousStage, value))
  }

  private setValueAtFirstStage(value: T): boolean {
    const { firstValue } = this
    const diff = getEntityDiff(firstValue, value)
    if (!diff) return false
    if (this.isTrain()) {
      delete (diff as { orientation?: unknown }).orientation
    }
    if (isEmpty(diff)) {
      return false
    }

    applyDiffToEntity(firstValue, diff)
    this.normalize()
    return true
  }

  /** The diff should have no redundant properties. Then it differs from the current one if and only if a value changes. */
  private setStageDiff(stage: StageNumber, diff: StageDiff<T> | nil): boolean {
    if (deepCompare(this.getStageDiff(stage), diff)) return false
    const stageDiffs = (this.stageDiffs ??= {})
    stageDiffs[stage] = diff
    this.normalize()
    return true
  }

  setPropAtStage<K extends keyof T>(stage: StageNumber, prop: K, value: T[K]): boolean {
    assert(stage >= this.firstStage, "stage must be >= first stage")
    const [oldValue] = this.getPropAtStage(stage, prop)
    if (deepCompare(oldValue, value)) return false
    this._applyDiffAtStage(stage, { [prop]: toDiffValue(value) } as StageDiffInternal<T>)
    return true
  }

  applyUpgradeAtStage(stage: StageNumber, newValue: NameAndQuality): boolean {
    const nameChanged = this.setPropAtStage(stage, "name", newValue.name)
    const qualityChanged = this.setPropAtStage(stage, "quality", newValue.quality)
    return nameChanged || qualityChanged
  }

  resetValue(stage: StageNumber): boolean {
    if (stage <= this.firstStage) return false
    return this.setStageDiff(stage, nil)
  }

  resetProp<K extends keyof T>(stage: StageNumber, prop: K): boolean {
    if (stage <= this.firstStage) return false
    const [valueBelow] = this.getPropAtStage(stage - 1, prop)
    return this.setPropAtStage(stage, prop, valueBelow)
  }

  movePropDown<K extends keyof T>(stage: StageNumber, prop: K): StageNumber | nil {
    const [hasDiff, curStageValue] = this.getStageDiffProp(stage, prop)
    if (!hasDiff) return nil

    const stageToApply = this.prevStageWithDiff(stage) ?? this.firstStage
    if (this.setPropAtStage(stageToApply, prop, curStageValue!)) return stageToApply
    return nil
  }

  moveValueDown(stage: StageNumber): StageNumber | nil {
    if (!this.hasStageDiff(stage)) return nil
    const stageToApply = this.prevStageWithDiff(stage) ?? this.firstStage
    if (this.adjustValueAtStage(stageToApply, this.getValueAtStage(stage)!)) return stageToApply
    return nil
  }

  setUnstagedValue(stage: StageNumber, value: UnstagedEntityProps | nil): boolean {
    return this.setProperty("unstagedValue", stage, value)
  }

  getUnstagedValue(stage: StageNumber): UnstagedEntityProps | nil {
    return this.getProperty("unstagedValue", stage)
  }

  isExcludedFromBlueprints(stage: StageNumber): boolean {
    return this.getProperty("excludedFromBlueprints", stage) == true
  }

  setExcludedFromBlueprints(stage: StageNumber, excluded: boolean): boolean {
    return this.setProperty("excludedFromBlueprints", stage, excluded ? true : nil)
  }

  setProperty<T extends keyof StageProperties>(key: T, stage: StageNumber, value: StageProperties[T] | nil): boolean {
    if (!this.isInStage(stage) || deepCompare(this.getProperty(key, stage), value)) return false
    const stageProperties = (this.stageProperties ??= {})
    const byStage: PRecord<StageNumber, StageProperties[T]> = (stageProperties[key] ??= {})
    byStage[stage] = value
    this.normalize()
    return true
  }
  getProperty<T extends keyof StageProperties>(key: T, stage: StageNumber): StageProperties[T] | nil {
    const stageProperties = this.stageProperties
    if (!stageProperties) return nil
    const byType = stageProperties[key]
    return byType && byType[stage]
  }
  getPropertyAllStages<T extends keyof StageProperties>(key: T): Record<StageNumber, StageProperties[T]> | nil {
    return this.stageProperties?.[key]
  }
  propertySetInAnyStage(key: keyof StageProperties): boolean {
    const stageProperties = this.stageProperties
    return stageProperties != nil && stageProperties[key] != nil
  }
  clearPropertyInAllStages<T extends keyof StageProperties>(key: T): void {
    const stageProperties = this.stageProperties
    if (!stageProperties) return
    delete stageProperties[key]
  }

  override insertStage(stageNumber: StageNumber): void {
    super.insertStage(stageNumber)
    const { stageProperties } = this
    if (stageProperties) {
      for (const [, byType] of pairs(stageProperties)) {
        shiftNumberKeysUp(byType, stageNumber)
      }
    }
    if (this.isPersistent()) {
      this.firstStage = 1
    }
  }

  protected override updateStageRanges(stageNumber: StageNumber, stageToMerge: StageNumber): void {
    super.updateStageRanges(stageNumber, stageToMerge)
    if (this.isPersistent()) {
      this.firstStage = 1
    }
  }

  /**
   * Shifts numeric keys down after stage deletion.
   * Extends base implementation to also shift stageProperties.
   */
  protected override shiftKeysDown(stageNumber: StageNumber): void {
    super.shiftKeysDown(stageNumber)
    const { stageProperties } = this
    if (stageProperties)
      for (const [, byType] of pairs(stageProperties)) {
        shiftNumberKeysDown(byType, stageNumber)
      }
  }
}
ProjectEntityImpl.prototype.applyDiff = applyDiffToEntity

export function newProjectEntity<E extends Entity>(
  entity: E,
  position: Position,
  direction: defines.direction,
  stageNumber: StageNumber,
  unstagedValue?: UnstagedEntityProps,
  id?: EntityId,
): InternalProjectEntity<E> {
  const result = new ProjectEntityImpl(stageNumber, entity, position, direction, id)
  if (unstagedValue) result.setUnstagedValue(stageNumber, unstagedValue)
  return result
}

const excludedTypes = newLuaSet("unit", "entity-ghost")

export function isWorldEntityProjectEntity(luaEntity: LuaEntity): boolean {
  return (
    luaEntity.valid &&
    luaEntity.is_entity_with_owner &&
    luaEntity.has_flag("player-creation") &&
    !excludedTypes.has(luaEntity.type) &&
    !excludedNames.has(luaEntity.name)
  )
}

/**
 * Gets the stage number this would merge with if this stage were to be deleted.
 */
export function getStageToMerge(stageNumber: StageNumber): StageNumber {
  if (stageNumber == 1) return 2
  return stageNumber - 1
}
