// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaPlayer, SurfaceIndex } from "factorio:runtime"
import expect from "tstl-expect"
import { CustomInputs, Prototypes } from "../../constants"
import { Events } from "../../lib"
import { getPlayer } from "../../lib/test/misc"
import { getProjectPlayerData } from "../../project/player-project-data"
import { _deleteAllProjects, createProject } from "../../project/Project"
import { updateMoveToolInCursor } from "../../ui/stage-move-tool"

let player: LuaPlayer
before_each(() => {
  player = getPlayer()
})
after_each(() => {
  player.cursor_stack!.clear()
  _deleteAllProjects()
})

function pressInput(input: CustomInputs.StageSelectNext | CustomInputs.StageSelectPrevious): void {
  Events.raiseFakeEvent(input, { player_index: player.index, cursor_position: { x: 0, y: 0 } })
}

test("selected stage starts out as the current stage", () => {
  const project = createProject("Test", 3)
  player.teleport([0, 0], project.surfaces.getSurface(2))

  const projectPlayerData = getProjectPlayerData(player.index, project)!
  expect(projectPlayerData.moveTargetStage).toBeNil()

  player.cursor_stack!.set_stack(Prototypes.StageMoveTool)
  updateMoveToolInCursor(player)

  expect(projectPlayerData.moveTargetStage).toBe(2)
  expect(player.cursor_stack!.label).toBe("Send to Stage 2")

  player.teleport([0, 0], project.surfaces.getSurface(1))

  expect(projectPlayerData.moveTargetStage).toBe(2) // still the same
  expect(player.cursor_stack!.label).toBe("Send to Stage 2")
})

test("removes item if not in a project", () => {
  player.teleport([0, 0], 1 as SurfaceIndex)
  player.cursor_stack!.set_stack(Prototypes.StageMoveTool)
  updateMoveToolInCursor(player)
  expect(player.cursor_stack!.valid_for_read).toBe(false)
})

test("stage select inputs change the selected stage", () => {
  const project = createProject("Test", 3)
  player.teleport([0, 0], project.surfaces.getSurface(2))
  after_ticks(1, () => {
    const projectPlayerData = getProjectPlayerData(player.index, project)!
    player.cursor_stack!.set_stack(Prototypes.StageMoveTool)
    updateMoveToolInCursor(player)

    expect(projectPlayerData.moveTargetStage).toBe(2)
    expect(player.cursor_stack!.label).toBe("Send to Stage 2")

    pressInput(CustomInputs.StageSelectNext)
    expect(projectPlayerData.moveTargetStage).toBe(3)
    expect(player.cursor_stack!.label).toBe("Send to Stage 3")
    pressInput(CustomInputs.StageSelectNext)
    expect(projectPlayerData.moveTargetStage).toBe(3) // max stage

    pressInput(CustomInputs.StageSelectPrevious)
    expect(projectPlayerData.moveTargetStage).toBe(2)
    expect(player.cursor_stack!.label).toBe("Send to Stage 2")
    pressInput(CustomInputs.StageSelectPrevious)
    expect(projectPlayerData.moveTargetStage).toBe(1)
    expect(player.cursor_stack!.label).toBe("Send to Stage 1")
    pressInput(CustomInputs.StageSelectPrevious)
    expect(projectPlayerData.moveTargetStage).toBe(1)
    expect(player.cursor_stack!.label).toBe("Send to Stage 1")
  })
})

test("labels filtered stage move tool <Not in a staged BP project> if not in a project", () => {
  player.teleport([0, 0], 1 as SurfaceIndex)
  player.cursor_stack!.set_stack(Prototypes.FilteredStageMoveTool)
  updateMoveToolInCursor(player)
  expect(player.cursor_stack!.label).toBe("<Not in a staged BP project>")
})

test("stage select input changes the selected stage with filtered stage move tool", () => {
  const project = createProject("Test", 3)
  player.teleport([0, 0], project.surfaces.getSurface(2))
  after_ticks(1, () => {
    const projectPlayerData = getProjectPlayerData(player.index, project)!
    player.cursor_stack!.set_stack(Prototypes.FilteredStageMoveTool)
    updateMoveToolInCursor(player)

    expect(projectPlayerData.moveTargetStage).toBe(2)
    expect(player.cursor_stack!.label).toBe("Send to Stage 2")

    pressInput(CustomInputs.StageSelectNext)
    expect(projectPlayerData.moveTargetStage).toBe(3)
    expect(player.cursor_stack!.label).toBe("Send to Stage 3")
  })
})
