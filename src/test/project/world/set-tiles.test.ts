// Copyright (c) 2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaSurface } from "factorio:runtime"
import expect from "tstl-expect"
import { Events } from "../../../lib"
import { BBox, Pos } from "../../../lib/geometry"
import { setTiles, setTilesAndCheckerboard, setTilesAndWater } from "../../../project/world/set-tiles"

const bbox = BBox.around({ x: 0, y: 0 }, 10)

let surface: LuaSurface
before_each(() => {
  surface = game.surfaces[1]
  surface.build_checkerboard(bbox.expand(20))
  surface.find_entities().forEach((entity) => entity.destroy())
})

after_each(() => {
  surface.build_checkerboard(bbox.expand(20))
  surface.find_entities().forEach((entity) => entity.destroy())
})

let eventCount = 0
Events.script_raised_set_tiles(() => {
  eventCount++
})
before_each(() => {
  eventCount = 0
})

function createChestAtOrigin(): void {
  assert(surface.create_entity({ name: "iron-chest", position: { x: 0.5, y: 0.5 } }))
}

function expectOriginNotFree(freeTiles: unknown): void {
  expect(freeTiles).not.toContainEqual(expect.tableContaining({ position: { x: 0, y: 0 } }))
  expect(freeTiles).toContainEqual(expect.tableContaining({ position: { x: 0, y: 1 } }))
}

test("setTiles()", () => {
  const result = setTiles(surface, bbox, "stone-path")
  expect(result).toBe(true)
  for (const tile of surface.find_tiles_filtered({ area: bbox })) {
    expect(tile).toMatchTable({
      name: "stone-path",
    })
  }
  expect(eventCount).toBe(1)
})

test("setTilesAndWater()", () => {
  setTiles(surface, bbox, "lab-white")
  eventCount = 0
  createChestAtOrigin()

  const [result, freeTiles] = setTilesAndWater(surface, bbox, "stone-path")
  expect(result).toBe(true)
  for (const tile of surface.find_tiles_filtered({ area: bbox })) {
    const expectedTile = Pos.isZero(tile.position) ? "stone-path" : "water"
    expect(tile).toMatchTable({
      name: expectedTile,
    })
  }
  expectOriginNotFree(freeTiles)

  expect(eventCount).toBe(1)
})

test("setTilesAndWater() returns false for a nonexistent tile", () => {
  const result = setTilesAndWater(surface, bbox, "this doesn't exist")
  expect(result).toEqual([false])
})

test("setTilesAndCheckerboard()", () => {
  setTiles(surface, bbox, "lab-white")
  createChestAtOrigin()
  eventCount = 0

  const [result, freeTiles] = setTilesAndCheckerboard(surface, bbox, "stone-path")
  expect(result).toBe(true)
  for (const tile of surface.find_tiles_filtered({ area: bbox })) {
    if (Pos.isZero(tile.position)) {
      expect(tile).toMatchTable({
        name: "stone-path",
      })
    } else {
      expect(tile).toMatchTable({
        name: expect.stringMatching("^lab%-"),
      })
    }
  }

  expectOriginNotFree(freeTiles)

  expect(eventCount).toBe(1)
})
