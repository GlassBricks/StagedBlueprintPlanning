// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BoundingBox, LuaSurface, Tile, TileWrite } from "factorio:runtime"
import { Mutable } from "../lib"
import { BBox, Position } from "../lib/geometry"
import { Stage } from "./Project"
import { withTileEventsDisabled } from "./world/disable-tile-events"
import { getTiles, setTiles, setTilesAndCheckerboard, setTilesAndWater } from "./world/set-tiles"
import { posToKey, solveSteinerErosion } from "./world/steiner-erosion"

export function setTilesForStage(stage: Stage): boolean {
  const tile = stage.project.settings.landfillTile.get()
  return tile != nil && setTiles(stage.getSurface(), stage.getBlueprintBBox(), tile)
}

export function setTilesAndWaterForStage(stage: Stage): boolean {
  return setTilesUnderEntities(stage, setTilesAndWater)
}

export function setTilesAndCheckerboardForStage(stage: Stage): boolean {
  return setTilesUnderEntities(stage, setTilesAndCheckerboard)
}

function setTilesUnderEntities(
  stage: Stage,
  fn: (
    surface: LuaSurface,
    area: BoundingBox,
    tileName: string,
  ) => LuaMultiReturn<[boolean, freeTiles?: Mutable<Tile>[]]>,
): boolean {
  const project = stage.project
  const tile = project.settings.landfillTile.get()
  if (tile == nil) return false
  const [success, freeTiles] = fn(stage.getSurface(), stage.getBlueprintBBox(), tile)
  if (!success) return false

  if (freeTiles && project.settings.stagedTilesEnabled.get()) {
    project.getWorldEdits().onTilesMined(freeTiles, stage.stageNumber)
    // Removing a saved tile also put back the default tile.
    fn(stage.getSurface(), stage.getBlueprintBBox(), tile)
  }

  return true
}

function applyOptimizedTiles(surface: LuaSurface, bbox: BBox, optimized: LuaSet<string>, tileName: string): void {
  const tiles: Mutable<TileWrite>[] = []

  for (const [x, y] of BBox.iterateTiles(bbox)) {
    const gridX = x - bbox.left_top.x
    const gridY = y - bbox.left_top.y
    const k = posToKey([gridX, gridY])

    tiles.push({
      position: { x, y },
      name: optimized.has(k) ? tileName : "empty-space",
    })
  }

  surface.set_tiles(tiles, true, true, true, true)
}

function syncStagedTiles(stage: Stage, bbox: BBox, optimized: LuaSet<string>, tileName: string): void {
  const tiles: { position: Position; name: string | nil }[] = []
  for (const [x, y] of BBox.iterateTiles(bbox)) {
    const gridKey = posToKey([x - bbox.left_top.x, y - bbox.left_top.y])
    tiles.push({ position: { x, y }, name: optimized.has(gridKey) ? tileName : nil })
  }
  stage.project.getWorldEdits().setTilesAtStage(tiles, stage.stageNumber)
}

export function resetSpacePlatformTiles(stage: Stage): boolean {
  const project = stage.project
  const surface = stage.getSurface()
  const area = stage.getBlueprintBBox()
  const bbox = BBox.load(area)

  const tileName = project.settings.landfillTile.get()
  if (!tileName) return false

  const tiles = getTiles(area, tileName)
  surface.set_tiles(tiles, true, "abort_on_collision")

  const emptyTiles = getTiles(area, "empty-space")
  surface.set_tiles(emptyTiles, true, "abort_on_collision")

  const required = new LuaSet<string>()
  const foundationTiles = surface.find_tiles_filtered({
    area,
    name: tileName,
  })

  for (const tile of foundationTiles) {
    const pos = tile.position
    const gridX = math.floor(pos.x - bbox.left_top.x)
    const gridY = math.floor(pos.y - bbox.left_top.y)
    required.add(posToKey([gridX, gridY]))
  }

  const size = BBox.size(bbox)
  const width = size.x
  const height = size.y
  const optimized = solveSteinerErosion(width, height, required)

  withTileEventsDisabled(() => {
    applyOptimizedTiles(surface, bbox, optimized, tileName)
  })

  if (project.settings.stagedTilesEnabled.get()) {
    syncStagedTiles(stage, bbox, optimized, tileName)
  }

  return true
}
