// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaSurface } from "factorio:runtime"
import { isEmpty, PRecord } from "../../lib"
import { Position } from "../../lib/geometry"
import { ContentWriteBack } from "../content/ContentWriteBack"
import { ReadonlyMap2D } from "../content/map2d"
import { ProjectContent } from "../content/ProjectContent"
import { StageNumber } from "../content/ProjectEntity"
import { withTileEventsDisabled } from "../disable-tile-events"
import { ProjectSettings } from "../ProjectSettings"
import { SurfaceProvider } from "./ProjectSurfaces"

/** Updates a project's tiles in the world. */
export class WorldTiles {
  constructor(
    private readonly content: ProjectContent,
    private readonly settings: ProjectSettings,
    private readonly surfaces: SurfaceProvider,
  ) {}

  /**
   * Updates each tile from the given stage, where it was changed, and in all later stages. If an entity blocks it in a
   * later stage, keeps the tile that is there, in the content too.
   */
  update(fromStageByPosition: ReadonlyMap2D<StageNumber>, writeBack: ContentWriteBack): void {
    if (isEmpty(fromStageByPosition)) return
    withTileEventsDisabled(() => {
      for (const [x, row] of pairs<PRecord<number, PRecord<number, StageNumber>>>(fromStageByPosition)) {
        for (const [y, fromStage] of pairs(row)) this.updateFrom({ x, y }, fromStage, writeBack)
      }
    })
  }

  /** Updates the tile in only this stage, even under an entity. */
  reset(position: Position, stage: StageNumber): void {
    withTileEventsDisabled(() => this.forceTile(position, stage))
  }

  private updateFrom(position: Position, fromStage: StageNumber, writeBack: ContentWriteBack): void {
    const lastStage = this.settings.stageCount()
    // When the last stage was discarded
    if (fromStage > lastStage) return
    this.forceTile(position, fromStage)
    for (const stage of $range(fromStage + 1, lastStage)) {
      const surface = this.surfaces.getSurface(stage)!
      const name = this.getExpectedTile(surface, position, stage)
      if (!trySetTile(surface, position, name)) {
        writeBack.adoptTile(position, stage, surface.get_tile(position.x, position.y).name)
      }
    }
  }

  private forceTile(position: Position, stage: StageNumber): void {
    const surface = this.surfaces.getSurface(stage)!
    const name = this.getExpectedTile(surface, position, stage)
    if (!trySetTile(surface, position, name)) surface.set_tiles([{ position, name }], true, false, true, false)
  }

  private getExpectedTile(surface: LuaSurface, position: Position, stage: StageNumber): string {
    const { x, y } = position
    const name = this.content.tiles.get(x, y)?.getTileAtStage(stage)
    if (name != nil) return name
    if (this.settings.isSpacePlatform()) return "empty-space"
    return surface.get_hidden_tile(position) ?? ((x + y) % 2 == 0 ? "lab-dark-1" : "lab-dark-2")
  }
}

/** False if an entity blocks it. */
function trySetTile(surface: LuaSurface, position: Position, name: string): boolean {
  const { x, y } = position
  surface.set_tiles([{ position, name }], true, "abort_on_collision", true, false)
  surface.find_entity("tile-ghost", { x: x + 0.5, y: y + 0.5 })?.destroy()
  return surface.get_tile(x, y).name == name
}
