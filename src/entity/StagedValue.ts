// Copyright (c) 2024 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import {
  isEmpty,
  Mutable,
  mutableShallowCopy,
  PRecord,
  PRRecord,
  shallowCopy,
  shiftNumberKeysDown,
  shiftNumberKeysUp,
} from "../lib"
import { StageNumber } from "./ProjectEntity"
import type { Fold } from "./undo-record"

export interface ReadonlyStagedValue<T, D> {
  readonly firstValue: T
  readonly firstStage: StageNumber
  readonly lastStage: StageNumber | nil

  isInStage(stage: StageNumber): boolean
  isPastLastStage(stage: StageNumber): boolean

  readonly stageDiffs?: PRRecord<StageNumber, D>
  hasStageDiff(stage?: StageNumber): boolean
  getStageDiff(stage: StageNumber): D | nil

  nextStageWithDiff(stage: StageNumber): StageNumber | nil
  prevStageWithDiff(stage: StageNumber): StageNumber | nil

  getValueAtStage(stage: StageNumber): Readonly<T> | nil
  iterateValues(
    start: StageNumber,
    end: StageNumber,
  ): LuaIterable<LuaMultiReturn<[StageNumber, Readonly<T> | nil, changed: boolean]>>
}

export interface StagedValue<T, D> extends ReadonlyStagedValue<T, D> {
  setFirstValueDirectly(value: T): void
  /** Returns what was folded into the first value, or removed. */
  setFirstStage(stage: StageNumber): Fold<D> | nil
  setLastStage(stage: StageNumber | nil): void
  setStageDiffsDirectly(stageDiffs: PRRecord<StageNumber, D> | nil): void

  adjustValueAtStage(stage: StageNumber, value: T): boolean
  insertStage(stageNumber: StageNumber): void
  resetValue(stage: StageNumber): boolean
  mergeStage(stageNumber: StageNumber): void
  discardStage(stageNumber: StageNumber): boolean
}

/** Moves the entries in stages `from` to `to` out of the table. Nil if there are none. */
export function takeStages<V>(
  byStage: PRecord<StageNumber, V>,
  from: StageNumber,
  to: StageNumber,
): PRecord<StageNumber, V> | nil {
  const taken: PRecord<StageNumber, V> = {}
  for (const [stage, value] of pairs(byStage)) {
    if (stage < from || stage > to) continue
    taken[stage] = value
    delete byStage[stage]
  }
  return isEmpty(taken) ? nil : taken
}

export abstract class BaseStagedValue<T, D> implements StagedValue<T, D> {
  stageDiffs?: PRecord<StageNumber, Mutable<D>>
  protected constructor(
    public firstStage: StageNumber,
    public firstValue: Mutable<T>,
  ) {}
  setFirstValueDirectly(value: T): void {
    this.firstValue = value
  }

  lastStage: StageNumber | nil

  isInStage(stage: StageNumber): boolean {
    return stage >= this.firstStage && !this.isPastLastStage(stage)
  }
  isPastLastStage(stage: StageNumber): boolean {
    return this.lastStage != nil && stage > this.lastStage
  }

  protected abstract applyDiff(this: void, value: Mutable<T>, diff: D): Mutable<T>

  /** The current first-value properties that the diffs change. */
  protected abstract getFirstValueReverseDiff(stageDiffs: PRRecord<StageNumber, D>): D

  setFirstStage(stage: StageNumber): Fold<D> | nil {
    const { firstStage, lastStage } = this
    if (this.oneStageOnly()) {
      this.lastStage = stage
      this.firstStage = stage
      return nil
    }
    if (lastStage) assert(stage <= lastStage, "stage must be <= last stage")
    const fold = stage > firstStage ? this.moveFirstStageUp(stage) : nil
    this.firstStage = stage
    return fold
  }
  protected moveFirstStageUp(newFirstStage: StageNumber): Fold<D> | nil {
    const stageDiffs = this.takeStageDiffs(1, newFirstStage)
    if (!stageDiffs) return nil
    const firstValue = this.getFirstValueReverseDiff(stageDiffs)
    for (const [, diff] of pairs(stageDiffs)) {
      this.firstValue = this.applyDiff(this.firstValue, diff)
    }
    return { firstValue, stageDiffs }
  }

  private takeStageDiffs(from: StageNumber, to: StageNumber): PRRecord<StageNumber, D> | nil {
    const { stageDiffs } = this
    if (!stageDiffs) return nil
    const taken = takeStages(stageDiffs, from, to)
    if (isEmpty(stageDiffs)) delete this.stageDiffs
    return taken
  }

  setLastStage(stage: StageNumber | nil): void {
    if (this.oneStageOnly()) {
      return
    }
    assert(!stage || stage >= this.firstStage, "stage must be >= first stage")
    const { lastStage } = this
    if (stage && (lastStage == nil || stage < lastStage)) this.moveLastStageDown(stage)
    this.lastStage = stage
  }

  protected moveLastStageDown(newLastStage: number): void {
    const { stageDiffs } = this
    if (stageDiffs && (this.lastStage == nil || newLastStage < this.lastStage)) {
      for (const [stageNumber] of pairs(stageDiffs)) {
        if (stageNumber > newLastStage) delete stageDiffs[stageNumber]
      }
      if (isEmpty(stageDiffs)) delete this.stageDiffs
    }
  }

  setStageDiffsDirectly(stageDiffs: PRRecord<StageNumber, D> | nil): void {
    this.stageDiffs = stageDiffs
  }
  hasStageDiff(stage?: StageNumber): boolean {
    const stageDiffs = this.stageDiffs
    if (!stageDiffs) return false
    if (stage) return stageDiffs[stage] != nil
    return next(stageDiffs)[0] != nil
  }
  getStageDiff(stage: StageNumber): D | nil {
    return this.stageDiffs?.[stage]
  }

  nextStageWithDiff(stage: StageNumber): StageNumber | nil {
    if (stage < this.firstStage) return nil
    const { stageDiffs } = this
    if (!stageDiffs) return nil
    for (const [curStage] of pairs(stageDiffs)) {
      if (curStage > stage) return curStage
    }
    return nil
  }

  prevStageWithDiff(stage: StageNumber): StageNumber | nil {
    if (stage <= this.firstStage) return nil
    const { stageDiffs } = this
    if (!stageDiffs) return nil
    let result: StageNumber | nil
    for (const [curStage] of pairs(stageDiffs)) {
      if (curStage >= stage) break
      result = curStage
    }
    return result
  }

  getValueAtStage(stage: StageNumber): Readonly<T> | nil {
    // assert(stage >= 1, "stage must be >= 1")
    if (!this.isInStage(stage)) return nil
    const { firstStage } = this
    if (stage < firstStage) return nil
    const { stageDiffs } = this
    if (!stageDiffs) return this.firstValue

    let value = mutableShallowCopy(this.firstValue)
    for (const [changedStage, diff] of pairs(stageDiffs)) {
      if (changedStage > stage) break
      value = this.applyDiff(value, diff)
    }
    return value
  }
  iterateValues(
    start: StageNumber,
    end: StageNumber,
  ): LuaIterable<LuaMultiReturn<[StageNumber, Readonly<T> | nil, changed: boolean]>>
  iterateValues(start: StageNumber, end: StageNumber): any {
    const stageDiffs = this.stageDiffs
    if (!stageDiffs) return this.iterateValuesNoDiffs(start, end)

    const { firstStage, firstValue } = this
    const lastStage = this.lastStage ?? end
    let value = this.getValueAtStage(start - 1) as T
    const applyDiff = this.applyDiff
    function iterNext(stageDiffs: PRRecord<StageNumber, D>, prevStage: StageNumber) {
      const nextStage = prevStage + 1
      if (nextStage > end) return $multi()
      if (nextStage < firstStage || nextStage > lastStage) return $multi(nextStage, nil, false)
      if (nextStage == firstStage) {
        value = shallowCopy(firstValue)
        return $multi(nextStage, value, true)
      }
      const diff = stageDiffs && stageDiffs[nextStage]
      if (diff) value = applyDiff(value, diff)
      return $multi(nextStage, value, diff != nil || nextStage == start)
    }
    return $multi<any>(iterNext, stageDiffs, start - 1)
  }

  oneStageOnly(): boolean {
    return false
  }

  private iterateValuesNoDiffs(start: StageNumber, end: StageNumber) {
    const { firstStage, firstValue } = this
    const lastStage = this.lastStage ?? end
    function next(_: any, prevStage: StageNumber) {
      const stage = prevStage + 1
      if (stage > end) return $multi()
      if (stage < firstStage || stage > lastStage) return $multi(stage, nil, false)
      return $multi(stage, firstValue, stage == firstStage || stage == start)
    }
    return $multi<any>(next, nil, start - 1)
  }
  abstract adjustValueAtStage(stage: StageNumber, value: T): boolean
  abstract resetValue(stage: StageNumber): boolean

  insertStage(stageNumber: StageNumber): void {
    if (this.firstStage >= stageNumber) this.firstStage++
    if (this.oneStageOnly()) {
      this.lastStage = this.firstStage
    } else if (this.lastStage && this.lastStage >= stageNumber - 1) this.lastStage++

    shiftNumberKeysUp(this, stageNumber)
    if (this.stageDiffs) shiftNumberKeysUp(this.stageDiffs, stageNumber)
  }

  /**
   * Shifts numeric keys down after stage deletion.
   * Subclasses override to shift their own stage-specific data.
   */
  protected shiftKeysDown(stageNumber: StageNumber): void {
    shiftNumberKeysDown(this, stageNumber)
    if (this.stageDiffs) shiftNumberKeysDown(this.stageDiffs, stageNumber)
  }

  /**
   * Updates firstStage and lastStage after stage deletion.
   */
  private updateStageRanges(stageNumber: StageNumber, stageToMerge: StageNumber): void {
    if (this.firstStage >= stageToMerge) this.firstStage--
    if (this.oneStageOnly()) {
      this.lastStage = this.firstStage
    } else if (this.lastStage && this.lastStage >= stageNumber) this.lastStage--
  }

  mergeStage(stageNumber: StageNumber): void {
    const stageToMerge = stageNumber == 1 ? 2 : stageNumber
    this.mergeStageDiffWithBelow(stageToMerge)
    this.updateStageRanges(stageNumber, stageToMerge)
    this.shiftKeysDown(stageNumber)
  }

  /**
   * Discards a stage without merging its contents.
   * Preserves absolute values in later stages by recalculating their diffs.
   */
  discardStage(stageNumber: StageNumber): boolean {
    const result = this.resetValue(stageNumber)
    this.updateStageRanges(stageNumber, stageNumber)
    this.shiftKeysDown(stageNumber)
    return result
  }

  private mergeStageDiffWithBelow(stage: StageNumber): void {
    if (stage <= this.firstStage) return
    if (!this.hasStageDiff(stage)) return
    this.adjustValueAtStage(stage - 1, this.getValueAtStage(stage)!)
  }
}
