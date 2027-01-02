// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { createProject } from "../../project/Project"
import { setTilesAndWaterForStage } from "../../project/stage-tiles"
import { fStubClass } from "../f-mock"

test("setTilesAndWaterForStage with staged tiles enabled", () => {
  const project = createProject("test", 2)
  const actions = fStubClass(project.getTileActions())
  project.settings.stagedTilesEnabled.set(true)

  setTilesAndWaterForStage(project.getStage(1)!)
  expect(actions.setTileAtStage).toHaveBeenCalledWith(expect.anything(), 1)
})
