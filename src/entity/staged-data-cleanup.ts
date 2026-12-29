// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { deepCompare, isEmpty, Mutable, PRecord, shallowCopy } from "../lib"
import { DiffValue, getNilPlaceholder } from "../utils/diff-value"
import { Entity } from "./Entity"
import { InternalProjectEntity, StageNumber, StageProperties } from "./ProjectEntity"
import { applyDiffToEntity, StageDiff } from "./stage-diff"

type MutableStageDiffs = PRecord<StageNumber, Mutable<StageDiff<Entity>>>

/**
 * Removes stage diffs and stage properties that are outside the entity's stages or have no effect.
 * `getValueAtStage` gives the same result as before, at every stage.
 *
 * Returns true if anything changed.
 */
export function cleanUpStagedData(entity: InternalProjectEntity): boolean {
  const diffsChanged = cleanUpStageDiffs(entity)
  const propertiesChanged = cleanUpStageProperties(entity)
  return diffsChanged || propertiesChanged
}

function cleanUpStageDiffs(entity: InternalProjectEntity): boolean {
  const stageDiffs: MutableStageDiffs | nil = entity.stageDiffs
  if (!stageDiffs) return false

  let changed = foldDiffsIntoFirstValue(entity, stageDiffs)
  const valueBelow = shallowCopy(entity.firstValue)
  for (const [stage, diff] of pairs(stageDiffs)) {
    if (entity.isPastLastStage(stage)) {
      delete stageDiffs[stage]
      changed = true
      continue
    }
    if (removeRedundantProps(valueBelow, diff)) changed = true
    applyDiffToEntity(valueBelow, diff)
    if (isEmpty(diff)) {
      delete stageDiffs[stage]
      changed = true
    }
  }
  if (isEmpty(stageDiffs)) {
    entity.setStageDiffsDirectly(nil)
    changed = true
  }
  return changed
}

function foldDiffsIntoFirstValue(entity: InternalProjectEntity, stageDiffs: MutableStageDiffs): boolean {
  let changed = false
  for (const [stage, diff] of pairs(stageDiffs)) {
    if (stage > entity.firstStage) break
    applyDiffToEntity(entity.firstValue, diff)
    delete stageDiffs[stage]
    changed = true
  }
  return changed
}

function removeRedundantProps(valueBelow: Entity, diff: Mutable<StageDiff<Entity>>): boolean {
  let changed = false
  for (const [key, diffValue] of pairs(diff)) {
    if (isSameValue(valueBelow[key], diffValue)) {
      delete diff[key]
      changed = true
    }
  }
  return changed
}

function isSameValue<T>(value: T, diffValue: DiffValue<T>): boolean {
  // The nil placeholder is an empty table, so deepCompare can't tell it from a real one.
  if (diffValue == getNilPlaceholder()) return value == nil
  return deepCompare(value, diffValue)
}

function cleanUpStageProperties(entity: InternalProjectEntity): boolean {
  let changed = false
  for (const key of keys<StageProperties>()) {
    const byStage = entity.getPropertyAllStages(key)
    if (!byStage) continue
    for (const [stage] of pairs(byStage)) {
      if (!entity.isInStage(stage) && entity.setProperty(key, stage, nil)) changed = true
    }
    if (isEmpty(byStage)) entity.clearPropertyInAllStages(key)
  }
  return changed
}
