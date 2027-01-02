// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { PRecord, PRRecord, shallowCopy } from "../lib"
import { Position } from "../lib/geometry"
import { ContentMutator } from "../project/content/ContentMutator"
import { ReadonlyMap2D } from "../project/content/map2d"
import { StageNumber } from "../project/content/ProjectEntity"
import { ProjectTile } from "../project/content/ProjectTile"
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
      deserializeTile(mutator, { x, y }, tileExport, unknownNames)
    }
  }
  for (const name of unknownNames) {
    log(`Skipped unknown tile when importing project: ${name}`)
  }
}

function deserializeTile(
  mutator: ContentMutator,
  position: Position,
  tileExport: TileExport,
  unknownNames: LuaSet<string>,
): void {
  // number keys iterate in ascending order, string keys might not
  const nameByStage: PRecord<StageNumber, string | NilPlaceholder> = {}
  for (const [stageKey, name] of pairs(tileExport)) {
    const stage = tonumber(stageKey)
    if (stage != nil) nameByStage[stage] = name
  }

  for (const [stage, name] of pairs(nameByStage)) {
    if (isNilPlaceholder(name) || name == oldNilMarker) {
      mutator.setTileAtStage(position, stage, nil)
    } else if (name in prototypes.tile) {
      mutator.setTileAtStage(position, stage, name)
    } else {
      unknownNames.add(name)
    }
  }
}
