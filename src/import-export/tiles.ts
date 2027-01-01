// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { PRecord, PRRecord, shallowCopy } from "../lib"
import { ContentMutator } from "../project/content/ContentMutator"
import { ReadonlyMap2D } from "../project/content/map2d"
import { StageNumber } from "../project/content/ProjectEntity"
import { createProjectTile, ProjectTile } from "../project/content/ProjectTile"
import { isNilPlaceholder, NilPlaceholder } from "../utils/diff-value"

/** Stood for the nil placeholder in tiles and blueprint settings, in exports from before 2.16.2. */

export const oldNilMarker = "__nil"
// JSON turns the keys of sparse tables into strings
type NumberKey = number | `${number}`

/** Tile name by stage. */
export type TileExport = PRRecord<NumberKey, string | NilPlaceholder>
/** Indexed by x, then y. */
export type TilesExport = PRRecord<NumberKey, PRRecord<NumberKey, TileExport>>

export function serializeTiles(tiles: ReadonlyMap2D<ProjectTile>): TilesExport {
  const result: PRecord<number, PRRecord<number, TileExport>> = {}
  for (const [x, row] of pairs(tiles.asRecord())) {
    const rowExport: PRecord<number, TileExport> = {}
    for (const [y, tile] of pairs(row)) {
      rowExport[y] = shallowCopy(tile.values)
    }
    result[x] = rowExport
  }
  return result
}

/** Tile names that don't exist in the current game are skipped. */
export function deserializeTiles(mutator: ContentMutator, tiles: TilesExport): void {
  const unknownNames = new LuaSet<string>()
  for (const [xKey, row] of pairs(tiles)) {
    for (const [yKey, tileExport] of pairs(row)) {
      const x = tonumber(xKey)
      const y = tonumber(yKey)
      if (x == nil || y == nil) continue
      const tile = deserializeTile(tileExport, unknownNames)
      if (!tile.isEmpty()) mutator.setTile({ x, y }, tile)
    }
  }
  for (const name of unknownNames) {
    log(`Skipped unknown tile when importing project: ${name}`)
  }
}

function deserializeTile(tileExport: TileExport, unknownNames: LuaSet<string>): ProjectTile {
  // number keys iterate in ascending order, string keys might not
  const nameByStage: PRecord<StageNumber, string | NilPlaceholder> = {}
  for (const [stageKey, name] of pairs(tileExport)) {
    const stage = tonumber(stageKey)
    if (stage != nil) nameByStage[stage] = name
  }

  const tile = createProjectTile()
  for (const [stage, name] of pairs(nameByStage)) {
    if (isNilPlaceholder(name) || name == oldNilMarker) {
      tile.setTileAtStage(stage, nil)
    } else if (name in prototypes.tile) {
      tile.setTileAtStage(stage, name)
    } else {
      unknownNames.add(name)
    }
  }
  return tile
}
