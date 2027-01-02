// Copyright (c) 2024 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { createProjectTile, InternalProjectTile } from "../../../project/content/ProjectTile"
import { newNilPlaceholder } from "../../../utils/diff-value"

describe("ProjectTile", () => {
  let tile: InternalProjectTile
  before_each(() => {
    tile = createProjectTile()
  })

  describe("getTileAtStage()", () => {
    test("returns value at exact stage", () => {
      tile.values[2] = "concrete"
      expect(tile.getTileAtStage(2)).toBe("concrete")
    })

    test("returns propagated value from earlier stage", () => {
      tile.values[2] = "concrete"
      expect(tile.getTileAtStage(3)).toBe("concrete")
      expect(tile.getTileAtStage(10)).toBe("concrete")
    })

    test("returns nil before first stage", () => {
      tile.values[2] = "concrete"
      expect(tile.getTileAtStage(1)).toBeNil()
    })

    test("returns nil when value is a nil placeholder", () => {
      tile.values[2] = "concrete"
      tile.values[4] = newNilPlaceholder()
      expect(tile.getTileAtStage(4)).toBeNil()
      expect(tile.getTileAtStage(5)).toBeNil()
    })

    test("handles value changes across stages", () => {
      tile.values[1] = "concrete"
      tile.values[3] = "stone-path"
      expect(tile.getTileAtStage(1)).toBe("concrete")
      expect(tile.getTileAtStage(2)).toBe("concrete")
      expect(tile.getTileAtStage(3)).toBe("stone-path")
      expect(tile.getTileAtStage(4)).toBe("stone-path")
    })
  })

  describe("setTileAtStage()", () => {
    test("sets value and creates entry", () => {
      tile.values[1] = "concrete"

      tile.setTileAtStage(3, "stone-path")

      expect(tile.values[3]).toBe("stone-path")
    })

    test("removes redundant entry when value matches previous", () => {
      tile.values[1] = "concrete"
      tile.values[3] = "stone-path"

      tile.setTileAtStage(3, "concrete")

      expect(tile.values[3]).toBeNil()
    })

    test("trims duplicate values after changed stage", () => {
      tile.values[1] = "concrete"
      tile.values[3] = "stone-path"
      tile.values[5] = "stone-path"

      tile.setTileAtStage(1, "stone-path")

      expect(tile.values).toEqual({ [1]: "stone-path" })
    })

    test("trims a later duplicate when value matches previous", () => {
      tile.values[1] = "concrete"
      tile.values[2] = "stone-path"
      tile.values[3] = "concrete"

      tile.setTileAtStage(2, "concrete")
      expect(tile.values).toEqual({ [1]: "concrete" })

      tile.setTileAtStage(1, "landfill")
      expect(tile.getTileAtStage(3)).toBe("landfill")
    })

    test("stops trimming at first different value", () => {
      tile.values[1] = "concrete"
      tile.values[3] = "stone-path"
      tile.values[5] = "landfill"

      tile.setTileAtStage(1, "stone-path")

      expect(tile.values).toEqual({ [1]: "stone-path", [5]: "landfill" })
    })

    test("sets nil value using a nil placeholder", () => {
      tile.values[1] = "concrete"

      tile.setTileAtStage(3, nil)

      expect(tile.values[3]).toEqual(newNilPlaceholder())
      expect(tile.getTileAtStage(3)).toBeNil()
    })

    test("removes nil entry when previous stage was already nil", () => {
      tile.values[1] = "concrete"
      tile.values[3] = newNilPlaceholder()

      tile.setTileAtStage(5, nil)

      expect(tile.values[5]).toBeNil()
    })
  })

  describe("isEmpty()", () => {
    test("returns true for empty tile", () => {
      expect(tile.isEmpty()).toBe(true)
    })

    test("returns false when tile has values", () => {
      tile.values[1] = "concrete"
      expect(tile.isEmpty()).toBe(false)
    })
  })

  describe("insertStage()", () => {
    test("shifts all stages at or after insertion point", () => {
      tile.values[2] = "concrete"
      tile.values[4] = "stone-path"

      tile.insertStage(3)

      expect(tile.values).toEqual({ [2]: "concrete", [5]: "stone-path" })
    })

    test("does not affect stages before insertion point", () => {
      tile.values[1] = "concrete"
      tile.values[4] = "stone-path"

      tile.insertStage(3)

      expect(tile.values[1]).toBe("concrete")
    })
  })

  describe("mergeStage()", () => {
    test("merges stage value with previous and shifts", () => {
      tile.values[1] = "concrete"
      tile.values[2] = "stone-path"
      tile.values[4] = "landfill"

      tile.mergeStage(2)

      expect(tile.values).toEqual({ [1]: "stone-path", [3]: "landfill" })
    })

    test("merges stage 2 into stage 1", () => {
      tile.values[1] = "concrete"
      tile.values[2] = "stone-path"

      tile.mergeStage(1)

      expect(tile.values[1]).toBe("stone-path")
    })

    test("merging stage 1 keeps its value if stage 2 has no other", () => {
      tile.values[1] = "concrete"
      tile.values[3] = "stone-path"

      tile.mergeStage(1)

      expect(tile.values).toEqual({ [1]: "concrete", [2]: "stone-path" })
    })
  })

  describe("discardStage()", () => {
    test("discards stage value without merging", () => {
      tile.values[1] = "concrete"
      tile.values[2] = "stone-path"
      tile.values[4] = "landfill"

      tile.discardStage(2)

      expect(tile.values).toEqual({ [1]: "concrete", [3]: "landfill" })
    })

    test("trims duplicates after discard", () => {
      tile.values[1] = "concrete"
      tile.values[2] = "stone-path"
      tile.values[3] = "concrete"

      tile.discardStage(2)

      expect(tile.values).toEqual({ [1]: "concrete" })
    })

    test("handles discarding stage 1", () => {
      tile.values[1] = "concrete"
      tile.values[2] = "stone-path"

      tile.discardStage(1)

      expect(tile.values).toEqual({ [1]: "stone-path" })
    })
  })
})
