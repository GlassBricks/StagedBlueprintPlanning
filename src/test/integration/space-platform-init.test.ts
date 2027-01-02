// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, TilePosition } from "factorio:runtime"
import expect from "tstl-expect"
import { assert } from "../../lib"
import { BBox } from "../../lib/geometry"
import { ProjectEntity, StageNumber } from "../../project/content/ProjectEntity"
import { _deleteAllProjects, createProject, Project } from "../../project/Project"
import { getProjectServices } from "../../project/project-services"
import { SpacePlatformSettings } from "../../project/world/surfaces"
import { assertEntityCorrect, countWorldUpdates } from "./integration-test-util"

before_each(() => {
  _deleteAllProjects()
})

function getHub(project: Project, stageNumber: StageNumber): [LuaEntity, ProjectEntity] {
  const stage = project.getStage(stageNumber)
  assert(stage, "Invalid stage number")
  const hubEntity = stage.getSurface().find_entities_filtered({ name: "space-platform-hub" })[0]
  assert(hubEntity, "Could not find hub entity")
  const hubProjectEntity = project.content.findCompatibleWithLuaEntity(hubEntity, nil, stageNumber)
  assert(hubProjectEntity, "Could not find hub project entity")
  return [hubEntity, hubProjectEntity]
}

function createSpacePlatformProject(quality: string = "normal"): Project {
  const settings: SpacePlatformSettings = {
    type: "spacePlatform",
    starterPack: { name: "space-platform-starter-pack", quality },
    initialPlanet: "nauvis",
  }
  return createProject("test", 3, settings)
}

describe("space platform hub", () => {
  before_each(() => {})
  test.each(["normal", "legendary"])(
    "hub automatically added to all stages when creating space platform project, with quality %s",
    (quality) => {
      const project = createSpacePlatformProject(quality)
      expect(project.settings.isSpacePlatform()).toBe(true)
      const [, hubEntity] = getHub(project, 1)

      expect(hubEntity.isPersistent()).toBe(true)
      expect(hubEntity.firstStage).toBe(1)
      expect(hubEntity.lastStage).toBeNil()

      const wq = getProjectServices(project).worldPresentation
      for (const stage of $range(1, project.settings.stageCount())) {
        const worldEntity = wq.getWorldEntity(hubEntity, stage)
        expect(worldEntity).toBeAny()
        expect(worldEntity!.name).toBe("space-platform-hub")
        expect(worldEntity!.position).toEqual(hubEntity.position)
        expect(worldEntity!.quality.name).toEqual(quality)
      }

      assertEntityCorrect(project, hubEntity, false, wq)
    },
  )

  test("hubs of all stages are read before the world is updated", () => {
    // Once for the hubs, and once for the tiles.
    expect(countWorldUpdates(() => createSpacePlatformProject())).toBe(2)
  })

  test.each([1, 2])("hub correct when inserting stage at %s", (stage) => {
    const project = createSpacePlatformProject()
    const [, projectEntity] = getHub(project, 1)

    project.insertStage(stage)

    const [newWorldEntity, newProjectEntity] = getHub(project, stage)
    expect(newProjectEntity).toBe(projectEntity)

    expect(projectEntity.firstStage).toBe(1)
    expect(projectEntity.lastStage).toBe(nil)

    expect(newWorldEntity.name).toBe("space-platform-hub")
    assertEntityCorrect(project, projectEntity, false, getProjectServices(project).worldPresentation)
  })
})

describe("space platform tiles", () => {
  test("default tiles added when project created", () => {
    const project = createSpacePlatformProject()
    expect(project.settings.stagedTilesEnabled.get()).toBe(true)

    const tiles = project.getStage(1)!.getSurface().find_tiles_filtered({ name: "space-platform-foundation" })
    expect(tiles.length).toBeGreaterThan(0)

    const missingPositions: TilePosition[] = []
    for (const { position } of tiles) {
      const projectTile = project.content.tiles.get(position.x, position.y)
      if (!projectTile) {
        missingPositions.push(position)
      } else {
        expect(projectTile.getTileAtStage(1)).toEqual("space-platform-foundation")
      }
    }

    expect(missingPositions).toEqual([])
  })

  test("default tiles removed when new stage added without them", () => {
    const project = createSpacePlatformProject()
    const surface = project.getStage(1)!.getSurface()
    const initialTiles = surface.find_tiles_filtered({ name: "space-platform-foundation" })
    expect(initialTiles.length).toBeGreaterThan(0)

    const positionsToRemove: TilePosition[] = []
    for (const [x, row] of pairs(project.content.tiles.asRecord())) {
      for (const [y] of pairs(row)) {
        const tileHasHub = surface.find_entities(BBox.around({ x, y }, 0.1)).length > 0
        if (!tileHasHub) {
          positionsToRemove.push({ x, y })
        }
      }
    }
    for (const position of positionsToRemove) {
      getProjectServices(project).mutator.setTileAtStage(position, 1, nil)
    }

    const newStage = project.insertStage(project.settings.stageCount())
    const newSurface = newStage.getSurface()
    const newSurfaceTiles = newSurface.find_tiles_filtered({ name: "space-platform-foundation" })

    const incorrectPositions: TilePosition[] = []
    for (const { position } of newSurfaceTiles) {
      const projectTile = project.content.tiles.get(position.x, position.y)
      if (!projectTile) {
        incorrectPositions.push(position)
      }
    }
    expect(incorrectPositions).toEqual([])
  })
})
