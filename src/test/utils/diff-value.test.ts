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
  newNilPlaceholder,
  toDiffValue,
} from "../../utils/diff-value"

test("isNilPlaceholder()", () => {
  expect(isNilPlaceholder(newNilPlaceholder())).toBe(true)
  expect(isNilPlaceholder({ __nil: true })).toBe(true)
  for (const value of [{}, { a: 1 }, "__nil", 1, true]) expect(isNilPlaceholder(value)).toBe(false)
  expect(isNilPlaceholder(nil)).toBe(false)
})

test("toDiffValue()", () => {
  expect(toDiffValue(1)).toBe(1)
  expect(toDiffValue(nil)).toEqual(newNilPlaceholder())
})

test("fromDiffValue()", () => {
  expect(fromDiffValue(1)).toBe(1)
  expect(fromDiffValue(newNilPlaceholder())).toBeNil()
})

test("getResultValue()", () => {
  expect(getResultValue(1, 2)).toBe(2)
  expect(getResultValue(1, nil)).toBe(1)
  expect(getResultValue(1, newNilPlaceholder())).toBeNil()
})

test("getDiff()", () => {
  expect(getDiff(1, 2)).toBe(2)
  expect(getDiff(1, 1)).toBeNil()
  expect(getDiff(1, nil)).toEqual(newNilPlaceholder())
})

test("isSameAsDiffValue()", () => {
  expect(isSameAsDiffValue({ a: 1 }, { a: 1 })).toBe(true)
  expect(isSameAsDiffValue({ a: 1 }, { a: 2 })).toBe(false)
  expect(isSameAsDiffValue(nil, newNilPlaceholder())).toBe(true)
  expect(isSameAsDiffValue<object>({}, newNilPlaceholder())).toBe(false)
  expect(isSameAsDiffValue<object>({}, {})).toBe(true)
  expect(isSameAsDiffValue<object | nil>(nil, {})).toBe(false)
})
