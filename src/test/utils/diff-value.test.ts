// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import {
  deepCopyWithDiffValues,
  fromDiffValue,
  getDiff,
  getNilPlaceholder,
  getResultValue,
  isSameAsDiffValue,
  NilPlaceholder,
  toDiffValue,
} from "../../utils/diff-value"

let nilPlaceholder: NilPlaceholder
before_all(() => {
  nilPlaceholder = getNilPlaceholder()
})
test("toDiffValue", () => {
  expect(toDiffValue(1)).toBe(1)
  expect(toDiffValue(nil)).toBe(nilPlaceholder)
})

test("fromDiffValue", () => {
  expect(fromDiffValue(1)).toBe(1)
  expect(fromDiffValue(nilPlaceholder)).toBe(nil)
})

test("getResultValue", () => {
  expect(getResultValue(1, 2)).toBe(2)
  expect(getResultValue(1, nil)).toBe(1)
  expect(getResultValue(1, nilPlaceholder)).toBe(nil)
})

test("getDiff", () => {
  expect(getDiff(1, 2)).toBe(2)
  expect(getDiff(1, 1)).toBe(nil)
  expect(getDiff(1, nil)).toBe(nilPlaceholder)
})

test("isSameAsDiffValue", () => {
  expect(isSameAsDiffValue({ a: 1 }, { a: 1 })).toBe(true)
  expect(isSameAsDiffValue({ a: 1 }, { a: 2 })).toBe(false)
  expect(isSameAsDiffValue(nil, nilPlaceholder)).toBe(true)
  expect(isSameAsDiffValue<object>({}, nilPlaceholder)).toBe(false)
  expect(isSameAsDiffValue<object>({}, {})).toBe(true)
  expect(isSameAsDiffValue<object | nil>(nil, {})).toBe(false)
})

test("deepCopyWithDiffValues", () => {
  const original = { a: { b: [1, 2] }, removed: nilPlaceholder }
  const copy = deepCopyWithDiffValues(original)
  expect(copy).toEqual(original)
  expect(copy).not.toBe(original)
  expect(copy.a.b).not.toBe(original.a.b)
  expect(copy.removed).toBe(nilPlaceholder)
  expect(deepCopyWithDiffValues(nil)).toBeNil()
})
