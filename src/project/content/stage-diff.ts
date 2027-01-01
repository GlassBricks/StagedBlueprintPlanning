// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { Entity } from "../../entity/Entity"
import { deepCompare, Mutable } from "../../lib"
import { DiffValue, isNilPlaceholder, newNilPlaceholder, NilPlaceholder } from "../../utils/diff-value"

export type StageDiff<E extends Entity> = {
  readonly [P in keyof E]?: DiffValue<E[P]>
}
export type StageDiffInternal<E extends Entity> = {
  readonly [P in keyof E]?: E[P] | NilPlaceholder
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
