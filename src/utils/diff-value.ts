// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { deepCompare, Events, Mutable, registerFunctions } from "../lib"

// eslint-disable-next-line @typescript-eslint/no-unused-vars
declare const NilPlaceholder: unique symbol

export type NilPlaceholder = typeof NilPlaceholder
declare const storage: {
  nilPlaceholder: NilPlaceholder
}
let nilPlaceholder: NilPlaceholder
export function getNilPlaceholder(): NilPlaceholder {
  return assert(nilPlaceholder)
}
Events.on_init(() => {
  nilPlaceholder = storage.nilPlaceholder = {} as any
})
Events.on_load(() => {
  nilPlaceholder = storage.nilPlaceholder
})
export type DiffValue<T> = T | NilPlaceholder
export function fromDiffValue<T>(value: DiffValue<T>): T {
  if (value == nilPlaceholder) return nil!
  return value
}
export function toDiffValue<T>(value: T): DiffValue<T> {
  return value == nil ? nilPlaceholder : value
}
export function getResultValue<T>(defaultValue: T, overrideValue: DiffValue<T> | nil): T {
  if (overrideValue == nil) return defaultValue
  if (overrideValue == nilPlaceholder) return nil!
  return overrideValue
}
registerFunctions("diff-value", {
  getActualValue: getResultValue,
})
/** `deepCompare` alone can't tell the nil placeholder from a real empty table. */
export function isSameAsDiffValue<T>(value: T, diffValue: DiffValue<T>): boolean {
  if (diffValue == nilPlaceholder) return value == nil
  return deepCompare(value, diffValue)
}
/** Keeps the nil placeholder itself, as it is compared by identity. */
export function deepCopyWithDiffValues<T>(value: T): T {
  if (value == nilPlaceholder || typeof value != "object") return value
  const result: Partial<Mutable<T>> = {}
  for (const [k, v] of pairs(value)) {
    result[k] = deepCopyWithDiffValues(v)
  }
  return result as T
}
export function getDiff<E>(before: E, after: E): DiffValue<E> | nil {
  if (deepCompare(before, after)) return nil
  return after == nil ? nilPlaceholder : after
}
