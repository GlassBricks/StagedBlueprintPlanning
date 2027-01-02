// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import type { Entity } from "../../entity/Entity"
import { Mutable, PRecord, PRRecord } from "../../lib"
import { isSameAsDiffValue } from "../../utils/diff-value"
import type { EntityId, ProjectEntity, StageNumber, StagePropertiesData } from "./ProjectEntity"
import { applyDiffToEntity, getEntityDiff, StageDiff } from "./stage-diff"

/**
 * Plain data. Except in a `DeleteRecord`, diffs are not shared with an entity in the content, as those change in place.
 * Property values can be shared, so they must only be replaced, never changed in place.
 */
export type UndoRecord = FirstStageRecord | LastStageRecord | DeleteRecord | ExcludeRecord | SettingsRecord

interface BaseRecord {
  /** Stamped by the content, and checked by `undo`. */
  readonly epoch: number
}

export interface FirstStageRecord extends BaseRecord {
  readonly kind: "first-stage"
  readonly entity: EntityId
  readonly oldStage: StageNumber
  readonly newStage: StageNumber
  readonly fold?: Fold
}

/** What raising the first stage took out of the stages below it. */
export interface Fold<D = StageDiff<Entity>> {
  /** Old values of the first-value properties the fold overwrote. */
  readonly firstValue: D
  readonly stageDiffs: PRRecord<StageNumber, D>
  readonly stageProperties?: StagePropertiesData
}

export interface LastStageRecord extends BaseRecord {
  readonly kind: "last-stage"
  readonly entity: EntityId
  readonly oldLastStage: StageNumber | nil
  readonly newLastStage: StageNumber | nil
  readonly dropped?: DroppedData
}

/** What lowering the last stage removed from the stages above it. */
export interface DroppedData<D = StageDiff<Entity>> {
  readonly stageDiffs?: PRRecord<StageNumber, D>
  readonly stageProperties?: StagePropertiesData
}

export interface DeleteRecord extends BaseRecord {
  readonly kind: "delete"
  readonly entity: ProjectEntity
  readonly wires: readonly SavedWire[]
}

export interface ExcludeRecord extends BaseRecord {
  readonly kind: "exclude"
  readonly entity: EntityId
  readonly stage: StageNumber
  readonly wasExcluded: boolean
}

/** For resetting settings, or moving them down. */
export interface SettingsRecord extends BaseRecord {
  readonly kind: "settings"
  readonly entity: EntityId
  readonly stage: StageNumber
  /** Only the properties that changed. */
  readonly oldValue: StageDiff<Entity>
  readonly newValue: StageDiff<Entity>
  /** Diffs in later stages, removed because they only repeated `newValue`. */
  readonly dropped: PRRecord<StageNumber, StageDiff<Entity>>
}

export type SavedWire = readonly [
  thisConnector: defines.wire_connector_id,
  otherId: EntityId,
  otherConnector: defines.wire_connector_id,
]

/** Whether the first value still has everything the fold put there. */
export function foldStillApplies(entity: ProjectEntity, fold: Fold): boolean {
  const foldedDiff: Mutable<StageDiff<Entity>> = {}
  for (const [, diff] of pairs(fold.stageDiffs)) {
    for (const [key, value] of pairs(diff)) foldedDiff[key] = value as never
  }
  for (const [key, value] of pairs(foldedDiff)) {
    if (!isSameAsDiffValue(entity.firstValue[key], value)) return false
  }
  return true
}

export interface StagedSettings {
  readonly firstValue: Entity
  readonly stageDiffs?: PRRecord<StageNumber, StageDiff<Entity>>
}

/** Changes `before.firstValue`. `stage` is the first stage whose value changed. */
export function getSettingsChange(
  before: StagedSettings,
  entity: ProjectEntity,
  stage: StageNumber,
): Pick<SettingsRecord, "oldValue" | "newValue" | "dropped"> {
  const oldValue: Mutable<Entity> = before.firstValue
  const dropped: PRecord<StageNumber, StageDiff<Entity>> = {}
  for (const [diffStage, diff] of pairs(before.stageDiffs ?? {})) {
    if (diffStage <= stage) applyDiffToEntity(oldValue, diff)
    else dropped[diffStage] = getMissingProps(diff, entity.getStageDiff(diffStage))
  }
  const newValue = assert(entity.getValueAtStage(stage))
  return {
    oldValue: getEntityDiff(newValue, oldValue) ?? {},
    newValue: getEntityDiff(oldValue, newValue) ?? {},
    dropped,
  }
}

function getMissingProps(before: StageDiff<Entity>, after: StageDiff<Entity> | nil): StageDiff<Entity> | nil {
  let result: Mutable<StageDiff<Entity>> | nil
  for (const [key, value] of pairs(before)) {
    if (after?.[key] != nil) continue
    result ??= {}
    result[key] = value as never
  }
  return result
}

/** False if the entity is not in the stage. */
export function hasValueAtStage(entity: ProjectEntity, stage: StageNumber, expected: StageDiff<Entity>): boolean {
  const value = entity.getValueAtStage(stage)
  if (!value) return false
  for (const [key, expectedValue] of pairs(expected)) {
    if (!isSameAsDiffValue<unknown>(value[key], expectedValue)) return false
  }
  return true
}
