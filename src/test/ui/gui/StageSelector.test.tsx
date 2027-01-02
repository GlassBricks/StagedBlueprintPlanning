// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { ListBoxGuiElement } from "factorio:runtime"
import expect from "tstl-expect"
import { FactorioJsx, renderNamed } from "../../../lib/factoriojsx"
import { ElementWrapper, makeWrapper } from "../../../lib/test/gui"
import { getPlayer } from "../../../lib/test/misc"
import { _deleteAllProjects, createProject, Project } from "../../../project/Project"
import { renderStageReferencePanel } from "../../../ui/gui/StageReferencesBox"
import { StageSelector } from "../../../ui/gui/StageSelector"

const referencePanelName = "bp100_stage-reference-box"

let project: Project
before_each(() => {
  project = createProject("Test", 2)
})
after_each(() => {
  getPlayer().gui.relative[referencePanelName]?.destroy()
  _deleteAllProjects()
})

function getStageNames(): unknown[] {
  return project.getAllStages().map((stage) => stage.getSettings().name.get())
}

test("StageSelector follows added and deleted stages of its project only", () => {
  const element = renderNamed(
    <StageSelector uses="list-box" project={project} />,
    makeWrapper(),
    "selector",
  ) as ListBoxGuiElement
  expect(element.items).toEqual(getStageNames())

  project.insertStage(1)
  expect(element.items).toHaveLength(3)
  expect(element.items).toEqual(getStageNames())

  project.mergeStage(2)
  expect(element.items).toHaveLength(2)
  expect(element.items).toEqual(getStageNames())

  element.items = ["unchanged"]
  createProject("Other", 2).insertStage(1)
  expect(element.items).toEqual(["unchanged"])
})

test("stage reference panel follows added and deleted stages", () => {
  renderStageReferencePanel(getPlayer(), project)
  const panel = new ElementWrapper(getPlayer().gui.relative[referencePanelName]!)
  const getCaptions = () => panel.findAll("label").map(({ element }) => element.caption)
  expect(getCaptions()).toEqual(getStageNames())

  project.insertStage(1)
  expect(getCaptions()).toEqual(getStageNames())
  project.discardStage(2)
  expect(getCaptions()).toEqual(getStageNames())
})
