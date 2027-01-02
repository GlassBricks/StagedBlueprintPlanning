// Copyright (c) 2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaSurface } from "factorio:runtime"
import expect from "tstl-expect"
import { createRollingStock } from "../../entity/createRollingStock"

describe("LuaEntity.direction", () => {
  let surface: LuaSurface
  before_all(() => {
    surface = game.surfaces[1]
  })
  before_each(() => {
    surface.find_entities().forEach((e) => e.destroy())
  })
  test("is the set direction for normal entities", () => {
    const entity = surface.create_entity({
      name: "transport-belt",
      position: { x: 0, y: 0 },
      direction: defines.direction.north,
    })!
    assert(entity)
    expect(entity.direction).toBe(defines.direction.north)

    entity.direction = defines.direction.east
    expect(entity.direction).toBe(defines.direction.east)
  })

  test("is not the opposite direction for output underground belts", () => {
    const entity = surface.create_entity({
      name: "underground-belt",
      position: { x: 0, y: 0 },
      direction: defines.direction.east,
      type: "input",
    })!
    assert(entity)
    expect(entity.direction).toBe(defines.direction.east)
    entity.destroy()
    const entity2 = surface.create_entity({
      name: "underground-belt",
      position: { x: 0, y: 0 },
      direction: defines.direction.east,
      type: "output",
    })!
    assert(entity2)
    expect(entity2.direction).toBe(defines.direction.east)
  })

  test("is always north for rolling stock", () => {
    const rollingStock = createRollingStock()
    assert(rollingStock)
    expect(rollingStock.direction).toBe(defines.direction.north)
  })

  test("is kept for assembling machine with no fluid inputs", () => {
    const assembler = surface.create_entity({
      name: "assembling-machine-2",
      position: { x: 0, y: 0 },
      recipe: "electric-engine-unit",
      direction: defines.direction.east,
    })!
    assert(assembler)
    expect(assembler.direction).toBe(defines.direction.east)

    assembler.set_recipe(nil)
    expect(assembler.direction).toBe(defines.direction.east)
  })
})
