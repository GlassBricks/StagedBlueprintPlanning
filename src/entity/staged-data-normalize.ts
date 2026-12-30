// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { isEmpty, Mutable, PRecord, shallowCopy } from "../lib"
import { isSameAsDiffValue } from "../utils/diff-value"
import type { Entity } from "./Entity"
import type { InternalProjectEntity, StageNumber } from "./ProjectEntity"
import { applyDiffToEntity, StageDiff } from "./stage-diff"

type MutableStageDiffs = PRecord<StageNumber, Mutable<StageDiff<Entity>>>

/**
 * Removes stage diffs and stage properties that are outside the entity's stages or have no effect.
 * Also removes train couplings, which older versions saved.
 * Otherwise, `getValueAtStage` gives the same result as before, at every stage.
 *
 * All that changes an entity's staged data ends with this, so that equal staged data always looks the same.
 *
 * Returns true if anything changed.
 */
export function normalizeStagedData(entity: InternalProjectEntity): boolean {
  const couplingRemoved = removeTrainCoupling(entity.firstValue)
  const diffsChanged = normalizeStageDiffs(entity)
  const propertiesChanged = normalizeStageProperties(entity)
  return couplingRemoved || diffsChanged || propertiesChanged
}

/**
 * The entity numbers of coupled carriages in a blueprint, which mean nothing outside it. Without them, a carriage is
 * coupled to those that it touches when it is built.
 */
export function removeTrainCoupling(value: object): boolean {
  assume<{ stock_connections?: unknown }>(value)
  if (value.stock_connections == nil) return false
  delete value.stock_connections
  return true
}

function normalizeStageDiffs(entity: InternalProjectEntity): boolean {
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
    delete entity.stageDiffs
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
    if (isSameAsDiffValue(valueBelow[key], diffValue)) {
      delete diff[key]
      changed = true
    }
  }
  return changed
}

function normalizeStageProperties(entity: InternalProjectEntity): boolean {
  const { stageProperties } = entity
  if (!stageProperties) return false

  let changed = false
  for (const [key, byStage] of pairs(stageProperties)) {
    for (const [stage] of pairs(byStage)) {
      if (entity.isInStage(stage)) continue
      delete byStage[stage]
      changed = true
    }
    if (isEmpty(byStage)) {
      delete stageProperties[key]
      changed = true
    }
  }
  return changed
}
