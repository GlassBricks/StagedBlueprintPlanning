// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import type { Entity } from "../../entity/Entity"
import { Mutable, PRRecord } from "../../lib"
import { isSameAsDiffValue } from "../../utils/diff-value"
import type { EntityId, ProjectEntity, StageNumber, StagePropertiesData } from "./ProjectEntity"
import type { StageDiff } from "./stage-diff"

/** Plain data, which shares no tables with an entity in the content, except in a `DeleteRecord`. */
export type UndoRecord = FirstStageRecord | LastStageRecord | DeleteRecord | ExcludeRecord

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
