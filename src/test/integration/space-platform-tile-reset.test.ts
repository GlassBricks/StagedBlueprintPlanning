// Copyright (c) 2025 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaTile, TileWrite } from "factorio:runtime"
import expect from "tstl-expect"
import { Mutable } from "../../lib"
import { BBox, Pos, Position } from "../../lib/geometry"
import { _deleteAllProjects, createProject, Project } from "../../project/Project"
import { resetSpacePlatformTiles } from "../../project/stage-tiles"
import { SpacePlatformSettings } from "../../project/world/surfaces"

before_each(() => {
  _deleteAllProjects()
})

function createSpacePlatformProject(): Project {
  const settings: SpacePlatformSettings = {
    type: "spacePlatform",
    starterPack: { name: "space-platform-starter-pack", quality: "normal" },
    initialPlanet: "nauvis",
  }
  return createProject("test", 2, settings)
}

function countTilesConnectedToFirst(tiles: LuaTile[]): number {
  const getKey = ({ x, y }: Position) => `${x},${y}`
  const positions = new LuaSet<string>()
  for (const tile of tiles) positions.add(getKey(tile.position))

  const queue: Position[] = [tiles[0].position]
  const visited = new LuaSet<string>()
  visited.add(getKey(tiles[0].position))

  while (queue.length > 0) {
    const { x, y } = queue.shift()!
    for (const dx of [-1, 0, 1]) {
      for (const dy of [-1, 0, 1]) {
        const neighbor = { x: x + dx, y: y + dy }
        const key = getKey(neighbor)
        if (!positions.has(key) || visited.has(key)) continue
        visited.add(key)
        queue.push(neighbor)
      }
    }
  }
  return table_size(visited)
}

describe("space platform foundation reset", () => {
  test("keeps connected foundation under scattered entities, and removes the rest", () => {
    const project = createSpacePlatformProject()
    project.settings.stagedTilesEnabled.set(true)
    const stage = project.getStage(1)!
    const surface = stage.getSurface()
    const bbox = stage.getBlueprintBBox()

    for (const position of [Pos(5, 5), Pos(15, 5), Pos(5, 15), Pos(15, 15)]) {
      surface.create_entity({ name: "assembling-machine-1", position, force: "player" })
    }

    const tileName = project.settings.landfillTile.get()!

    const allTiles: Mutable<TileWrite>[] = []
    for (const [x, y] of BBox.iterateTiles(BBox.load(bbox))) {
      allTiles.push({
        name: tileName,
        position: { x, y },
      })
    }
    surface.set_tiles(allTiles, true)

    const initialCount = surface.count_tiles_filtered({
      area: bbox,
      name: tileName,
    })

    resetSpacePlatformTiles(stage)

    const finalCount = surface.count_tiles_filtered({
      area: bbox,
      name: tileName,
    })

    expect(finalCount).toBeLessThan(initialCount)
    expect(finalCount).toBeGreaterThan(0)

    const entities = surface.find_entities_filtered({ area: bbox })
    for (const entity of entities) {
      const tile = surface.get_tile(entity.position.x, entity.position.y)
      expect(tile.name).toBe(tileName)
    }

    const platformTiles = surface.find_tiles_filtered({
      area: bbox,
      name: tileName,
    })
    for (const tile of platformTiles) {
      const projectTile = project.content.tiles.get(tile.position.x, tile.position.y)
      expect(projectTile).toBeAny()
      expect(projectTile!.getTileAtStage(stage.stageNumber)).toBe(tileName)
    }

    expect(countTilesConnectedToFirst(platformTiles)).toBe(platformTiles.length)
  })
})
