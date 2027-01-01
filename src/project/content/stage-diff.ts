// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { Entity } from "../../entity/Entity"
import { deepCompare, Mutable, PRecord } from "../../lib"
import { DiffValue, isNilPlaceholder, newNilPlaceholder, NilPlaceholder, toDiffValue } from "../../utils/diff-value"

export type StageDiff<E extends Entity> = {
  readonly [P in keyof E]?: DiffValue<E[P]>
}
export type StageDiffInternal<E extends Entity> = {
  readonly [P in keyof E]?: E[P] | NilPlaceholder
}

/** Each pair is one setting: a diff has either both or none. */
export const pairedProps = [
  ["name", "quality"],
  ["recipe", "recipe_quality"],
] as const

const partnerProps: PRecord<string, string> = {}
for (const [first, second] of pairedProps) {
  partnerProps[first] = second
  partnerProps[second] = first
}

/** The property that is one setting with `prop`, if any. */
export function getPartnerProp(prop: string): string | nil {
  return partnerProps[prop]
}

/** The value can be from before or after the diff, as they only differ in what the diff has. */
export function addMissingPartnerProps(diff: object, value: object): boolean {
  assume<Record<string, unknown>>(diff)
  assume<Record<string, unknown>>(value)
  let changed = false
  for (const [first, second] of pairedProps) {
    const hasFirst = diff[first] != nil
    if (hasFirst == (diff[second] != nil)) continue
    const missing = hasFirst ? second : first
    diff[missing] = toDiffValue(value[missing])
    changed = true
  }
  return changed
}

const ignoredProps = newLuaSet<keyof any>("position", "direction")
export function getEntityDiff<E extends Entity>(below: E, above: E): Mutable<StageDiff<E>> | nil {
  let changes: any = nil
  for (const [key, value] of pairs(above)) {
    if (!ignoredProps.has(key) && !deepCompare(value, below[key])) {
      changes ??= {}
      changes[key] = value
    }
  }
  for (const [key] of pairs(below)) {
    if (!ignoredProps.has(key) && above[key] == nil) {
      changes ??= {}
      changes[key] = newNilPlaceholder()
    }
  }
  if (changes) addMissingPartnerProps(changes, above)
  return changes
}

export function applyDiffToEntity<E extends Entity = Entity>(entity: Mutable<E>, diff: StageDiff<E>): E {
  for (const [key, value] of pairs(diff)) {
    if (isNilPlaceholder(value)) {
      delete entity[key]
    } else {
      entity[key] = value as any
    }
  }
  return entity
}
