// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import type { AssemblingMachineEntity, Entity } from "../../entity/Entity"
import { removeTrainCoupling } from "../../entity/save-load"
import { isEmpty, Mutable, PRecord, shallowCopy } from "../../lib"
import { fromDiffValue, isSameAsDiffValue, toDiffValue } from "../../utils/diff-value"
import type { InternalProjectEntity, StageNumber } from "./ProjectEntity"
import { addMissingPartnerProps, applyDiffToEntity, getPartnerProp, pairedProps, StageDiff } from "./stage-diff"

type MutableStageDiffs = PRecord<StageNumber, Mutable<StageDiff<Entity>>>

/**
 * Removes stage diffs and stage properties that are outside the entity's stages or have no effect.
 * Also removes train couplings, which older versions saved, and completes recipes without a quality.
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

function normalizeStageDiffs(entity: InternalProjectEntity): boolean {
  const stageDiffs: MutableStageDiffs | nil = entity.stageDiffs
  if (!stageDiffs) return completeRecipe(entity.firstValue)

  let changed = foldDiffsIntoFirstValue(entity, stageDiffs)
  if (completeRecipe(entity.firstValue)) changed = true
  const valueBelow = shallowCopy(entity.firstValue)
  for (const [stage, diff] of pairs(stageDiffs)) {
    if (entity.isPastLastStage(stage)) {
      delete stageDiffs[stage]
      changed = true
      continue
    }
    // Older versions saved these properties as separate changes.
    if (addMissingPartnerProps(diff, valueBelow)) changed = true
    if (completeRecipeDiff(diff)) changed = true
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

/** Factorio gives a recipe a quality, and no quality without a recipe. */
function completeRecipe(value: Mutable<AssemblingMachineEntity>): boolean {
  const quality = value.recipe == nil ? nil : (value.recipe_quality ?? "normal")
  if (value.recipe_quality == quality) return false
  value.recipe_quality = quality
  return true
}

function completeRecipeDiff(diff: Mutable<StageDiff<AssemblingMachineEntity>>): boolean {
  if (diff.recipe == nil) return false
  const value = { name: "", recipe: fromDiffValue(diff.recipe), recipe_quality: fromDiffValue(diff.recipe_quality) }
  if (!completeRecipe(value)) return false
  diff.recipe_quality = toDiffValue(value.recipe_quality)
  return true
}

function removeRedundantProps(valueBelow: Entity, diff: Mutable<StageDiff<Entity>>): boolean {
  let changed = removeRedundantPairs(valueBelow, diff)
  for (const [key, diffValue] of pairs(diff)) {
    if (getPartnerProp(key) == nil && isSameAsDiffValue(valueBelow[key], diffValue)) {
      delete diff[key]
      changed = true
    }
  }
  return changed
}

function removeRedundantPairs(valueBelow: object, diff: object): boolean {
  assume<Record<string, unknown>>(valueBelow)
  assume<Record<string, unknown>>(diff)
  let changed = false
  for (const [first, second] of pairedProps) {
    if (diff[first] == nil) continue
    if (!isSameAsDiffValue(valueBelow[first], diff[first])) continue
    if (!isSameAsDiffValue(valueBelow[second], diff[second])) continue
    delete diff[first]
    delete diff[second]
    changed = true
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
