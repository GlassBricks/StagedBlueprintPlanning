// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { ReadonlyMap2D } from "../entity/map2d"
import { MutableProjectContent } from "../entity/ProjectContent"
import { StageNumber } from "../entity/ProjectEntity"
import { PRecord, PRRecord } from "../lib"
import { createProjectTile, ProjectTile } from "../tiles/ProjectTile"
import { getNilPlaceholder } from "../utils/diff-value"

const noTileMarker = "__nil"

// JSON turns the keys of sparse tables into strings
type NumberKey = number | `${number}`

/** Tile name by stage, or "__nil" where the tile is removed. */
export type TileExport = PRRecord<NumberKey, string>
/** Indexed by x, then y. */
export type TilesExport = PRRecord<NumberKey, PRRecord<NumberKey, TileExport>>

export function serializeTiles(tiles: ReadonlyMap2D<ProjectTile>): TilesExport {
  const result: PRecord<number, PRRecord<number, TileExport>> = {}
  for (const [x, row] of pairs(tiles.asRecord())) {
    const rowExport: PRecord<number, TileExport> = {}
    for (const [y, tile] of pairs(row)) {
      rowExport[y] = serializeTile(tile)
    }
    result[x] = rowExport
  }
  return result
}

function serializeTile(tile: ProjectTile): TileExport {
  const result: PRecord<StageNumber, string> = {}
  for (const [stage, value] of pairs(tile.values)) {
    result[stage] = value == getNilPlaceholder() ? noTileMarker : value
  }
  return result
}

/** Tile names that don't exist in the current game are skipped. */
export function deserializeTiles(content: MutableProjectContent, tiles: TilesExport): void {
  const unknownNames = new LuaSet<string>()
  for (const [xKey, row] of pairs(tiles)) {
    for (const [yKey, tileExport] of pairs(row)) {
      const x = tonumber(xKey)
      const y = tonumber(yKey)
      if (x == nil || y == nil) continue
      const tile = deserializeTile(tileExport, unknownNames)
      if (!tile.isEmpty()) content.setTile({ x, y }, tile)
    }
  }
  for (const name of unknownNames) {
    log(`Skipped unknown tile when importing project: ${name}`)
  }
}

function deserializeTile(tileExport: TileExport, unknownNames: LuaSet<string>): ProjectTile {
  // number keys iterate in ascending order, string keys might not
  const nameByStage: PRecord<StageNumber, string> = {}
  for (const [stageKey, name] of pairs(tileExport)) {
    const stage = tonumber(stageKey)
    if (stage != nil) nameByStage[stage] = name
  }

  const tile = createProjectTile()
  for (const [stage, name] of pairs(nameByStage)) {
    if (name == noTileMarker) {
      tile.setTileAtStage(stage, nil)
    } else if (name in prototypes.tile) {
      tile.setTileAtStage(stage, name)
    } else {
      unknownNames.add(name)
    }
  }
  return tile
}
