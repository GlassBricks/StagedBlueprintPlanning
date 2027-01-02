// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { LinkedMap2D, Map2D, newLinkedMap2d, newMap2d } from "../../../project/content/map2d"

interface Foo {
  [x: number]: string
  _next?: Foo
}

describe("LinkedMap2D", () => {
  let map: LinkedMap2D<Foo>

  before_each(() => {
    map = newLinkedMap2d()
  })

  test("add and get", () => {
    map.add(1, 1, ["a"])
    expect(map.get(1, 1)).toEqual(["a"])
  })

  test("add and get multiple", () => {
    map.add(1, 1, ["a"])
    map.add(1, 1, ["b"])
    expect(map.get(1, 1)).toEqual({
      [1]: "b",
      _next: ["a"],
    })
  })

  test("add in multiple coords", () => {
    map.add(1, 1, ["a"])
    map.add(2, 2, ["b"])
    expect(map.get(1, 1)).toEqual(["a"])
    expect(map.get(2, 2)).toEqual(["b"])
  })

  test("remove and get first", () => {
    const valueA: Foo = ["a"]
    map.add(1, 1, valueA)
    map.add(1, 1, ["b"])
    map.delete(1, 1, valueA)
    expect(map.get(1, 1)).toEqual(["b"])
  })

  test("remove and get second", () => {
    const valueA: Foo = ["a"]
    map.add(1, 1, ["b"])
    map.add(1, 1, valueA)
    expect(valueA._next).toBeAny()
    map.delete(1, 1, valueA)
    expect(valueA._next).toBeNil()
    expect(map.get(1, 1)).toEqual(["b"])
  })

  test("three elements, removing second", () => {
    const valueB: Foo = ["b"]
    map.add(1, 1, ["a"])
    map.add(1, 1, valueB)
    map.add(1, 1, ["c"])
    map.delete(1, 1, valueB)
    expect(map.get(1, 1)).toEqual({
      [1]: "c",
      _next: ["a"],
    })
    expect(valueB._next).toBeNil()
  })

  test("removes empty entries", () => {
    const valueA = ["a"]
    map.add(1, 1, valueA)
    map.delete(1, 1, valueA)
    expect(map).toEqual({})
  })

  test("removes empty from multiple values", () => {
    const valueA = ["a"]
    const valueB = ["b"]
    map.add(1, 1, valueA)
    map.add(1, 1, valueB)
    map.delete(1, 1, valueA)
    map.delete(1, 1, valueB)
    expect(map).toEqual({})
  })
})

describe("Map2D", () => {
  let map: Map2D<string>

  before_each(() => {
    map = newMap2d()
  })

  test("set and get", () => {
    map.set(1, 1, "a")
    expect(map.get(1, 1)).toBe("a")
    expect(map[1]![1]).toBe("a")
    expect(map.get(2, 1)).toBeNil()
    expect(map[2]).toBeNil()
  })

  test("set and get at same position", () => {
    map.set(1, 1, "a")
    map.set(1, 1, "b")
    expect(map[1]![1]).toBe("b")
    expect(map.get(1, 1)).toBe("b")
  })

  test("delete", () => {
    map.set(1, 1, "a")
    map.delete(1, 1)
    expect(map.get(1, 1)).toBeNil()
    expect(map[1]).toBeNil()
  })

  test("delete with other value at same x", () => {
    map.set(1, 1, "a")
    map.set(1, 2, "b")
    map.delete(1, 1)
    expect(map.get(1, 1)).toBeNil()
    expect(map[1]![2]).toBe("b")
  })

  test("set at multiple positions", () => {
    map.set(1, 1, "a")
    map.set(2, 2, "b")
    expect(map[1]![1]).toBe("a")
    expect(map[2]![2]).toBe("b")
  })
})
