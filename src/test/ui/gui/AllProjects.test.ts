// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import * as mod_gui from "mod-gui"
import expect from "tstl-expect"
import { Styles } from "../../../constants"
import { ElementWrapper } from "../../../lib/test/gui"
import { getPlayer } from "../../../lib/test/misc"
import { _deleteAllProjects, createProject, Project } from "../../../project/Project"
import { moveProjectDown, moveProjectUp } from "../../../project/project-list"
import { toggleAllProjects } from "../../../ui/gui/AllProjects"
import { AllProjectsName } from "../../../ui/gui/gui-constants"
import { closeAllProjects } from "../../../ui/gui/gui-utils"
import { exitProject, teleportToProject } from "../../../ui/player-current-stage"

let projectA: Project
let projectB: Project
before_each(() => {
  projectA = createProject("A", 2)
  projectB = createProject("B", 2)
  toggleAllProjects(getPlayer())
})
after_each(() => {
  closeAllProjects(getPlayer())
  _deleteAllProjects()
})

const projectNames = ["A", "B", "C"]
function getButtons() {
  return new ElementWrapper(mod_gui.get_frame_flow(getPlayer())[AllProjectsName]!)
    .findAll("button", ({ caption }) => projectNames.includes(caption as string))
    .map(({ element }) => element)
}
function getListedNames(): unknown[] {
  return getButtons().map(({ caption }) => caption)
}
function getActiveNames(): unknown[] {
  return getButtons()
    .filter(({ style }) => style.name == Styles.FakeListBoxItemActive)
    .map(({ caption }) => caption)
}

test("lists created, deleted and reordered projects", () => {
  expect(getListedNames()).toEqual(["A", "B"])
  const projectC = createProject("C", 1)
  expect(getListedNames()).toEqual(["A", "B", "C"])
  moveProjectUp(projectC)
  expect(getListedNames()).toEqual(["A", "C", "B"])
  moveProjectDown(projectA)
  expect(getListedNames()).toEqual(["C", "A", "B"])
  projectC.delete()
  expect(getListedNames()).toEqual(["A", "B"])
})

test("only the current project is active", () => {
  const player = getPlayer()
  expect(getActiveNames()).toEqual([])
  teleportToProject(player, projectA)
  after_ticks(1, () => {
    expect(getActiveNames()).toEqual(["A"])
    teleportToProject(player, projectB)
    after_ticks(1, () => {
      expect(getActiveNames()).toEqual(["B"])
      createProject("C", 1)
      expect(getActiveNames()).toEqual(["B"])
      exitProject(player)
      after_ticks(1, () => {
        expect(getActiveNames()).toEqual([])
      })
    })
  })
})

test("deleting the current project updates the list", () => {
  teleportToProject(getPlayer(), projectA)
  after_ticks(1, () => {
    expect(getActiveNames()).toEqual(["A"])
    projectA.delete()
    expect(getListedNames()).toEqual(["B"])
    expect(getActiveNames()).toEqual([])
  })
})
