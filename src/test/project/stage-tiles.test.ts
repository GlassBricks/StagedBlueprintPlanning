// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { Pos } from "../../lib/geometry"
import { _deleteAllProjects, createProject } from "../../project/Project"
import { getProjectServices } from "../../project/project-services"
import { setTilesAndWaterForStage } from "../../project/stage-tiles"
import { raiseBuilt } from "../integration/integration-test-util"

after_each(() => _deleteAllProjects())

test("setTilesAndWaterForStage() with staged tiles enabled sets free tiles to water, and removes them from the project", () => {
  const project = createProject("test", 2)
  project.settings.stagedTilesEnabled.set(true)
  const stage = project.getStage(1)!
  const surface = stage.getSurface()
  const { mutator } = getProjectServices(project)
  for (const x of [0, 1, 2]) mutator.setTileAtStage(Pos(x, 0), 1, "concrete")
  for (const x of [0, 2]) {
    raiseBuilt(surface.create_entity({ name: "iron-chest", position: Pos(x + 0.5, 0.5), force: "player" })!)
  }

  setTilesAndWaterForStage(stage)

  expect([0, 1, 2].map((x) => surface.get_tile(x, 0).name)).toEqual(["landfill", "water", "landfill"])
  const getSavedTile = (x: number) => project.content.tiles.get(x, 0)?.getTileAtStage(1)
  expect([0, 1, 2].map((x) => getSavedTile(x) ?? "none")).toEqual(["landfill", "none", "landfill"])
})
