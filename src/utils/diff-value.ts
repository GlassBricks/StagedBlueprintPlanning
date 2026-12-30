// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { deepCompare, registerFunctions } from "../lib"
import { Migrations } from "../lib/migration"

/** Stands for nil in a diff, where nil itself means no change. Checked by content, so it can be copied and exported. */
export interface NilPlaceholder {
  readonly __nil: true
}
/** A new table each time: a shared one would become a different table than the ones in `storage` after a reload. */
export function newNilPlaceholder(): NilPlaceholder {
  return { __nil: true }
}

export function isNilPlaceholder(value: unknown): value is NilPlaceholder {
  return typeof value == "object" && (value as Partial<NilPlaceholder>).__nil == true
}

export type DiffValue<T> = T | NilPlaceholder
export function fromDiffValue<T>(value: DiffValue<T>): T {
  if (isNilPlaceholder(value)) return nil!
  return value
}
export function toDiffValue<T>(value: T): DiffValue<T> {
  return value == nil ? newNilPlaceholder() : value
}
export function getResultValue<T>(defaultValue: T, overrideValue: DiffValue<T> | nil): T {
  if (overrideValue == nil) return defaultValue
  if (isNilPlaceholder(overrideValue)) return nil!
  return overrideValue
}
registerFunctions("diff-value", {
  getActualValue: getResultValue,
})
export function isSameAsDiffValue<T>(value: T, diffValue: DiffValue<T>): boolean {
  return deepCompare(toDiffValue(value), diffValue)
}
export function getDiff<E>(before: E, after: E): DiffValue<E> | nil {
  if (deepCompare(before, after)) return nil
  return after == nil ? newNilPlaceholder() : after
}

declare const storage: {
  nilPlaceholder?: { __nil?: true }
}
// All older references share this table. Early, as other migrations read diffs.
Migrations.early($CURRENT_VERSION, () => {
  if (storage.nilPlaceholder) storage.nilPlaceholder.__nil = true
  delete storage.nilPlaceholder
})
