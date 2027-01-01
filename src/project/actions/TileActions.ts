import { getPrototypeInfo } from "../../entity/prototype-info"
import { Position } from "../../lib/geometry"
import { ContentMutator } from "../content/ContentMutator"
import { ProjectContent } from "../content/ProjectContent"
import { StageNumber } from "../content/ProjectEntity"
import { createProjectTile, ProjectTile } from "../content/ProjectTile"
import { ProjectSettings } from "../ProjectSettings"
import { SurfaceProvider } from "../world/EntityHighlights"
import { WorldPresentation } from "../world/WorldPresentation"

export class TileActions {
  private readonly content: ProjectContent

  constructor(
    private readonly mutator: ContentMutator,
    private readonly worldPresentation: WorldPresentation,
    private readonly settings: ProjectSettings,
    private readonly surfaces: SurfaceProvider,
  ) {
    this.content = mutator.content
  }

  setTileAtStage(position: Position, stage: StageNumber, value: string | nil): void {
    let tile = this.content.tiles.get(position.x, position.y)

    if (!tile && value != nil) {
      tile = createProjectTile()
      this.mutator.setTile(position, tile)
    }

    if (!tile) return

    tile.setTileAtStage(stage, value)

    const wasEmpty = tile.isEmpty()
    if (wasEmpty) {
      this.mutator.deleteTile(position)
    }

    const collision = this.worldPresentation.updateTiles(position, stage)

    if (collision) {
      if (wasEmpty) {
        tile = createProjectTile()
        this.mutator.setTile(position, tile)
      }
      tile.setTileAtStage(collision.stage, collision.actualValue)
    }
  }

  scanProjectForExistingTiles(): void {
    const bbox = this.content.computeBoundingBox()
    const tilesToUpdateArray: Array<[Position, ProjectTile]> = []
    const tilesToUpdateSet = new LuaSet<ProjectTile>()

    for (const stage of $range(1, this.settings.stageCount())) {
      const surface = this.surfaces.getSurface(stage)!
      const tiles = surface.find_tiles_filtered({
        area: bbox,
        name: Object.keys(getPrototypeInfo().blueprintableTiles),
      })

      for (const tile of tiles) {
        const position = tile.position
        let projectTile = this.content.tiles.get(position.x, position.y)

        if (!projectTile) {
          projectTile = createProjectTile()
          this.mutator.setTile(position, projectTile)
        }

        projectTile.setTileAtStage(stage, tile.name)
        if (!tilesToUpdateSet.has(projectTile)) {
          tilesToUpdateArray.push([position, projectTile])
          tilesToUpdateSet.add(projectTile)
        }
      }
    }

    for (const [position, tile] of tilesToUpdateArray) {
      this.worldPresentation.updateTiles(position, tile.getFirstStage())
    }
  }

  onTileBuilt(position: Position, name: string, stage: StageNumber): void {
    if (!getPrototypeInfo().blueprintableTiles.has(name)) {
      this.setTileAtStage(position, stage, nil)
      return
    }
    this.setTileAtStage(position, stage, name)
  }

  onTileMined(position: Position, stage: StageNumber): void {
    this.setTileAtStage(position, stage, nil)
  }
}
