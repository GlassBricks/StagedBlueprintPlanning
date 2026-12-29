// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import {
  fromDiffValue,
  getDiff,
  getResultValue,
  isNilPlaceholder,
  isSameAsDiffValue,
  nilPlaceholder,
  toDiffValue,
} from "../../utils/diff-value"

test("isNilPlaceholder", () => {
  expect(isNilPlaceholder(nilPlaceholder)).toBe(true)
  expect(isNilPlaceholder({ __nil: true })).toBe(true)
  for (const value of [{}, { a: 1 }, "__nil", 1, true]) expect(isNilPlaceholder(value)).toBe(false)
  expect(isNilPlaceholder(nil)).toBe(false)
})

test("toDiffValue", () => {
  expect(toDiffValue(1)).toBe(1)
  expect(toDiffValue(nil)).toEqual(nilPlaceholder)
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
  expect(getDiff(1, nil)).toEqual(nilPlaceholder)
})

test("isSameAsDiffValue", () => {
  expect(isSameAsDiffValue({ a: 1 }, { a: 1 })).toBe(true)
  expect(isSameAsDiffValue({ a: 1 }, { a: 2 })).toBe(false)
  expect(isSameAsDiffValue(nil, nilPlaceholder)).toBe(true)
  expect(isSameAsDiffValue<object>({}, nilPlaceholder)).toBe(false)
  expect(isSameAsDiffValue<object>({}, {})).toBe(true)
  expect(isSameAsDiffValue<object | nil>(nil, {})).toBe(false)
})
