// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { importProject } from "../../import-export"
import { exportProject, importProjectDataOnly, ProjectExport } from "../../import-export/project"
import { deserializeTiles, TilesExport } from "../../import-export/tiles"
import { Position } from "../../lib/geometry"
import { ContentMutator } from "../../project/content/ContentMutator"
import { newProjectContent } from "../../project/content/ProjectContent"
import { StageNumber } from "../../project/content/ProjectEntity"
import { _deleteAllProjects, createProject, Project } from "../../project/Project"
import { getProjectServices } from "../../project/project-services"
import { rebuildStage } from "../../project/stage-operations"
import { SpacePlatformSettings } from "../../project/world/surfaces"

const foundation = "space-platform-foundation"
const platformSettings: SpacePlatformSettings = {
  type: "spacePlatform",
  starterPack: { name: "space-platform-starter-pack", quality: "normal" },
}

after_each(() => {
  _deleteAllProjects()
})

function createProjectWithStagedTiles(numStages: number): Project {
  const project = createProject("Test", numStages)
  project.settings.stagedTilesEnabled.set(true)
  return project
}

function throughJson(data: ProjectExport): ProjectExport {
  return helpers.json_to_table(helpers.table_to_json(data)) as ProjectExport
}

function tileNames(project: Project, { x, y }: Position): (string | false)[] {
  const tile = project.content.tiles.get(x, y)
  return project.getAllStages().map((stage) => tile?.getTileAtStage(stage.stageNumber) ?? false)
}

function deserializeTileValues(tiles: TilesExport, { x, y }: Position) {
  const content = newProjectContent()
  const mutator = new ContentMutator(content, nil)
  deserializeTiles(mutator, tiles)
  return content.tiles.get(x, y)?.values
}

test("exports tiles by position and stage", () => {
  const project = createProjectWithStagedTiles(3)
  getProjectServices(project).mutator.setTileAtStage({ x: -3, y: 7 }, 1, "landfill")
  getProjectServices(project).mutator.setTileAtStage({ x: -3, y: 7 }, 3, nil)

  expect(exportProject(project).tiles).toEqual({ [-3]: { 7: { 1: "landfill", 3: { __nil: true } } } })
})

test("imports the older form of the nil placeholder", () => {
  const values = deserializeTileValues({ 0: { 0: { 1: "landfill", 3: "__nil" } } }, { x: 0, y: 0 })
  expect(values).toEqual({ 1: "landfill", 3: { __nil: true } })
})

test("round trips tiles through JSON", () => {
  const project = createProjectWithStagedTiles(4)
  const tiles: [Position, StageNumber, string | nil][] = [
    [{ x: -3, y: -7 }, 1, "landfill"],
    [{ x: -3, y: -7 }, 3, nil],
    [{ x: 0, y: 0 }, 2, "stone-path"],
    [{ x: 0, y: 0 }, 4, "concrete"],
    [{ x: 1, y: 1 }, 1, "concrete"],
    [{ x: 1, y: 1 }, 2, nil],
    [{ x: 1, y: 1 }, 3, "stone-path"],
    [{ x: 1, y: 2 }, 3, "concrete"],
    [{ x: 5, y: 1 }, 1, "concrete"],
  ]
  for (const [position, stage, name] of tiles) {
    getProjectServices(project).mutator.setTileAtStage(position, stage, name)
  }

  const exported = exportProject(project)
  const imported = importProjectDataOnly(throughJson(exported))

  for (const [position] of tiles) {
    expect(tileNames(imported, position)).toEqual(tileNames(project, position))
  }
  expect(exportProject(imported).tiles).toEqual(exported.tiles)
})

test("does not export tiles if staged tiles are disabled", () => {
  const project = createProjectWithStagedTiles(1)
  getProjectServices(project).mutator.setTileAtStage({ x: 0, y: 0 }, 1, "landfill")
  project.settings.stagedTilesEnabled.set(false)

  expect(exportProject(project).tiles).toBeNil()
})

test("imports project without tiles (backward compatibility)", () => {
  const imported = importProjectDataOnly({ stages: [{ name: "Stage 1" }], entities: [], stagedTilesEnabled: true })
  expect(imported.content.tiles).toEqual({})
})

describe("unknown tile names", () => {
  test("keeps the previous stage's tile", () => {
    const values = deserializeTileValues(
      { 0: { 0: { 1: "landfill", 2: "not-a-tile", 3: "landfill", 4: "concrete" } } },
      { x: 0, y: 0 },
    )
    expect(values).toEqual({ 1: "landfill", 4: "concrete" })
  })

  test("omits tiles with no known names", () => {
    const values = deserializeTileValues({ 0: { 0: { 1: "not-a-tile", 2: "__nil" } } }, { x: 0, y: 0 })
    expect(values).toBeNil()
  })
})

test("places imported tiles in the world", () => {
  const project = createProjectWithStagedTiles(3)
  getProjectServices(project).mutator.setTileAtStage({ x: 2, y: 3 }, 2, "concrete")

  const imported = importProject(throughJson(exportProject(project)))
  if (typeof imported == "string") error(imported)
  for (const stage of $range(1, 3)) rebuildStage(imported.getStage(stage)!)

  const worldTiles = imported.getAllStages().map((stage) => stage.getSurface().get_tile(2, 3).name)
  expect(worldTiles[0]).not.toBe("concrete")
  expect(worldTiles[1]).toBe("concrete")
  expect(worldTiles[2]).toBe("concrete")
})

test("space platform keeps exported tiles instead of adding starter tiles", () => {
  const project = createProject("Test", 2, platformSettings)
  const starterTile = { x: 0, y: 0 }
  const addedTile = { x: 20, y: 20 }
  expect(tileNames(project, starterTile)).toEqual([foundation, foundation])
  getProjectServices(project).mutator.setTileAtStage(addedTile, 2, foundation)

  const exported = exportProject(project)
  const imported = importProjectDataOnly(throughJson(exported))

  expect(tileNames(imported, addedTile)).toEqual([false, foundation])
  expect(exportProject(imported).tiles).toEqual(exported.tiles)
})
