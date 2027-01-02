// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect, { AnySelflessFun, mock, MockNoSelf } from "tstl-expect"
import { getIconsFromSettings } from "../../blueprints/blueprint-settings"
import { _deleteAllProjects, createProject, getStageAtSurface, Project } from "../../project/Project"
import { getProjectById, projectCreated, projectDeleted, stageAdded, stageDeleted } from "../../project/project-list"
import { getProjectServices } from "../../project/project-services"
import { getCurrentValues } from "../../utils/properties-obj"

let projectCreatedListener: MockNoSelf<AnySelflessFun>
let projectDeletedListener: MockNoSelf<AnySelflessFun>
let stageAddedListener: MockNoSelf<AnySelflessFun>
let stageDeletedListener: MockNoSelf<AnySelflessFun>
before_each(() => {
  projectCreatedListener = mock.fnNoSelf()
  projectDeletedListener = mock.fnNoSelf()
  projectCreated.addListener(projectCreatedListener)
  projectDeleted.addListener(projectDeletedListener)
  stageAddedListener = mock.fnNoSelf()
  stageDeletedListener = mock.fnNoSelf()
  stageAdded.addListener(stageAddedListener)
  stageDeleted.addListener(stageDeletedListener)
})
after_each(() => {
  projectCreated.removeListener(projectCreatedListener)
  projectDeleted.removeListener(projectDeletedListener)
  stageAdded.removeListener(stageAddedListener)
  stageDeleted.removeListener(stageDeletedListener)
  _deleteAllProjects()
})

test("creating project fires projectCreated event", () => {
  const project = createProject("Mock", 0)
  expect(projectCreatedListener).toHaveBeenCalledWith(project)
})

test("getProjectById()", () => {
  const project = createProject("Test2", 0)
  expect(getProjectById(project.id)).toBe(project)
})

test("getStageAtSurface()", () => {
  const project = createProject("Mock", 2)
  const stage1 = project.getStage(1)!
  const stage2 = project.getStage(2)!
  expect(getStageAtSurface(stage1.getSurface().index)).toBe(stage1)
  expect(getStageAtSurface(stage2.getSurface().index)).toBe(stage2)
})

describe("deletion", () => {
  test("sets to invalid", () => {
    const project = createProject("Test", 0)
    project.delete()
    expect(project.valid).toBe(false)
  })
  test("sets stages to invalid", () => {
    const project = createProject("Test", 1)
    const stage = project.getStage(1)!
    expect(stage.valid).toBe(true)
    project.delete()
    expect(stage.valid).toBe(false)
  })
  test("fires projectDeleted event", () => {
    const project = createProject("Mock", 0)
    project.delete()
    expect(projectDeletedListener).toHaveBeenCalledWith(project)
  })
})

describe("stages", () => {
  let project: Project
  before_each(() => {
    project = createProject("Test", 2)
  })
  test("has stageNumber", () => {
    expect(project.getStage(1)!.stageNumber).toBe(1)
    expect(project.getStage(2)!.stageNumber).toBe(2)
  })
  test("has initial name", () => {
    const stage = project.getStage(1)!
    expect(stage.getSettings().name.get()).toBe("Stage 1")
  })
})

test("inserting stage", () => {
  const project = createProject("Mock", 2)
  const oldStage = project.getStage(1)!

  const stage = project.insertStage(1)

  expect(oldStage.getSurface().index).not.toEqual(stage.getSurface().index)

  expect(stage.stageNumber).toBe(1)
  expect(oldStage.stageNumber).toBe(2)

  expect(getStageAtSurface(stage.getSurface().index)).toBe(stage)
  expect(getStageAtSurface(oldStage.getSurface().index)).toBe(oldStage)

  expect(stage.getSettings().name.get()).toBe("Stage 0")
  expect(getIconsFromSettings(getCurrentValues(stage.getBlueprintSettingsView()))).toBeNil()

  expect(project.getStage(1)!).toEqual(stage)
  expect(project.getStage(2)!).toEqual(oldStage)

  expect(stageAddedListener).toHaveBeenCalledWith(project, stage)

  const anotherInserted = project.insertStage(1)
  expect(anotherInserted).not.toBe(stage)
  expect(getStageAtSurface(anotherInserted.getSurface().index)).toEqual(anotherInserted)
  expect(getStageAtSurface(stage.getSurface().index)).toEqual(stage)
  expect(getStageAtSurface(oldStage.getSurface().index)).toEqual(oldStage)
  expect(anotherInserted.getSettings().name.get()).toBe("New Stage")

  expect(anotherInserted.stageNumber).toBe(1)
  expect(stage.stageNumber).toBe(2)
  expect(oldStage.stageNumber).toBe(3)

  expect(project.getStage(1)!).toEqual(anotherInserted)
  expect(project.getStage(2)!).toEqual(stage)
  expect(project.getStage(3)!).toEqual(oldStage)
})

test("deleting stage", () => {
  const project = createProject("Test", 3)

  const stage1 = project.getStage(1)!
  const stage2 = project.getStage(2)!
  const stage3 = project.getStage(3)!

  const stage2Surface = stage2.getSurface().index
  project.mergeStage(2)

  expect(stage2.valid).toBe(false)

  expect(stage1.stageNumber).toBe(1)
  expect(stage3.stageNumber).toBe(2)

  expect(getStageAtSurface(stage1.getSurface().index)).toBe(stage1)
  expect(getStageAtSurface(stage3.getSurface().index)).toBe(stage3)
  expect(getStageAtSurface(stage2Surface)).toBeNil()

  expect(project.getStage(1)!).toEqual(stage1)
  expect(project.getStage(2)!).toEqual(stage3)

  expect(stageDeletedListener).toHaveBeenCalledWith(project, stage2)
})

test("deleting surface deletes stage", () => {
  const project = createProject("Test", 2)
  const stage = project.getStage(2)!
  game.delete_surface(stage.getSurface())
  async()
  after_ticks(1, () => {
    expect(stage.valid).toBe(false)
    done()
  })
})

test("deleting last stage deletes project", () => {
  const project = createProject("Test", 1)
  const stage = project.getStage(1)!
  stage.deleteByMerging()
  expect(project.valid).toBe(false)
})

describe("discardStage()", () => {
  test("discards stage and raises events", () => {
    const project = createProject("Test", 3)

    const stage1 = project.getStage(1)!
    const stage2 = project.getStage(2)!
    const stage3 = project.getStage(3)!

    project.discardStage(2)

    expect(stage2.valid).toBe(false)
    expect(stage1.stageNumber).toBe(1)
    expect(stage3.stageNumber).toBe(2)

    expect(stageDeletedListener).toHaveBeenCalledWith(project, stage2)
  })

  test("deletes entire project when discarding only stage", () => {
    const project = createProject("Test", 1)
    const stage = project.getStage(1)!

    project.discardStage(1)

    expect(project.valid).toBe(false)
    expect(stage.valid).toBe(false)
  })
})

test.each(["insertStage", "mergeStage", "discardStage"] as const)(
  "%s raises an error inside a transaction, and changes nothing",
  (method) => {
    const project = createProject("Test", 3)
    const stages = [...project.getAllStages()]
    expect(() => getProjectServices(project).mutator.transaction(() => void project[method](2))).toError(
      "inside a transaction",
    )
    expect(project.settings.stageCount()).toBe(3)
    expect([...project.getAllStages()]).toEqual(stages)
    for (const stage of stages) expect(stage.valid).toBe(true)
    expect(stageDeletedListener).not.toHaveBeenCalled()
  },
)
