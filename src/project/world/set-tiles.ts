// Copyright (c) 2022 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BoundingBox, LuaSurface, Tile, TileWrite } from "factorio:runtime"
import { Mutable } from "../../lib"
import { BBox } from "../../lib/geometry"
import { newMap2d } from "../content/map2d"
import { withTileEventsDisabled } from "../disable-tile-events"

export function getTiles(area: BoundingBox, tile: string): Mutable<TileWrite>[] {
  const tiles: TileWrite[] = []
  let i = 0
  for (const [x, y] of BBox.roundTile(area).iterateTiles()) {
    i++
    tiles[i - 1] = {
      name: tile,
      position: { x, y },
    }
  }
  return tiles
}

function getTilesFilteredByUnderEntity(
  surface: LuaSurface,
  area: BoundingBox,
  resetWaterTiles: boolean,
): {
  underEntityTiles: Mutable<Tile>[]
  freeTiles: Mutable<Tile>[]
} {
  const oldTiles = surface.find_tiles_filtered({ area })
  const oldTileMap = newMap2d<string>()
  for (const {
    name,
    position: { x, y },
  } of oldTiles)
    oldTileMap.set(x, y, name)

  surface.set_tiles(getTiles(area, "water"), false, "abort_on_collision")

  const freeTiles: Mutable<Tile>[] = []
  for (const freeTile of surface.find_tiles_filtered({ area, name: "water" })) {
    const { x, y } = freeTile.position
    const oldTile = oldTileMap.get(x, y)
    oldTileMap.delete(x, y)
    freeTiles.push({
      name: oldTile ?? "water",
      position: { x, y },
    })
  }
  if (resetWaterTiles) {
    surface.set_tiles(freeTiles, true, "abort_on_collision")
  }

  const underEntityTiles: Mutable<Tile>[] = []

  for (const [x, row] of pairs(oldTileMap.asRecord())) {
    for (const [y, name] of pairs(row)) {
      underEntityTiles.push({
        name,
        position: { x, y },
      })
    }
  }
  return { underEntityTiles, freeTiles }
}

export function setTiles(surface: LuaSurface, area: BoundingBox, tile: string): boolean {
  if (!(tile in prototypes.tile)) return false
  const tiles = getTiles(area, tile)
  surface.set_tiles(tiles, true, "abort_on_collision", true, true)
  return true
}

export function setTilesAndWater(
  surface: LuaSurface,
  area: BoundingBox,
  tileName: string,
): LuaMultiReturn<[boolean, freeTiles?: Mutable<Tile>[]]> {
  if (!("water" in prototypes.tile && tileName in prototypes.tile)) return $multi(false)
  const { underEntityTiles, freeTiles } = getTilesFilteredByUnderEntity(surface, area, false)
  for (const tile of underEntityTiles) {
    tile.name = tileName
  }
  surface.set_tiles(underEntityTiles, true, "abort_on_collision", true, true)

  return $multi(true, freeTiles)
}

export function setTilesAndCheckerboard(
  surface: LuaSurface,
  area: BoundingBox,
  tileName: string,
): LuaMultiReturn<[boolean, freeTiles?: Mutable<Tile>[]]> {
  if (!("water" in prototypes.tile && tileName in prototypes.tile)) return $multi(false)
  withTileEventsDisabled(surface.build_checkerboard, area)
  const { underEntityTiles, freeTiles } = getTilesFilteredByUnderEntity(surface, area, true)
  for (const tile of underEntityTiles) {
    tile.name = tileName
  }
  surface.set_tiles(underEntityTiles, true, "abort_on_collision", true, true)
  return $multi(true, freeTiles)
}

export function setCheckerboard(surface: LuaSurface, area: BoundingBox): void {
  surface.build_checkerboard(area)
}
