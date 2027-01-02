// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { getPrototypeInfo } from "../../entity/prototype-info"
import { Position } from "../../lib/geometry"
import { ContentMutator } from "../content/ContentMutator"
import { StageNumber } from "../content/ProjectEntity"
import { ProjectSettings } from "../ProjectSettings"
import { SurfaceProvider } from "../world/ProjectSurfaces"
import { ProjectTransactions } from "../world/ProjectTransactions"

interface TileChange {
  readonly position: Position
  /** Nil for the surface's default tile. */
  readonly name?: string | nil
}

export class TileActions {
  constructor(
    private readonly mutator: ContentMutator,
    private readonly transactions: ProjectTransactions,
    private readonly settings: ProjectSettings,
    private readonly surfaces: SurfaceProvider,
  ) {}

  setTileAtStage(position: Position, stage: StageNumber, name: string | nil): void {
    this.mutator.setTileAtStage(position, stage, name)
  }

  setTilesAtStage(tiles: readonly TileChange[], stage: StageNumber): void {
    this.transactions.transaction(() => {
      for (const { position, name } of tiles) this.mutator.setTileAtStage(position, stage, name)
    })
  }

  onTilesBuilt(tiles: readonly TileChange[], stage: StageNumber): void {
    const { blueprintableTiles } = getPrototypeInfo()
    this.setTilesAtStage(
      tiles.map(({ position, name }) => ({ position, name: name && blueprintableTiles.has(name) ? name : nil })),
      stage,
    )
  }

  onTilesMined(tiles: readonly { readonly position: Position }[], stage: StageNumber): void {
    this.setTilesAtStage(
      tiles.map(({ position }) => ({ position })),
      stage,
    )
  }

  scanProjectForExistingTiles(): void {
    const area = this.mutator.content.computeBoundingBox()
    const name = Object.keys(getPrototypeInfo().blueprintableTiles)
    this.transactions.transaction(() => {
      for (const stage of $range(1, this.settings.stageCount())) {
        this.setTilesAtStage(this.surfaces.getSurface(stage)!.find_tiles_filtered({ area, name }), stage)
      }
    })
  }
}
