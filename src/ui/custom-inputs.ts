// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { CustomInputEvent, LocalisedString, LuaPlayer } from "factorio:runtime"
import { submitProjectBlueprintBookTask } from "../blueprints/blueprint-creation"
import { CustomInputs, Prototypes } from "../constants"
import { ProtectedEvents } from "../lib"
import { L_Interaction } from "../locale"
import { getAllProjects } from "../project/project-list"
import {
  enterLastProject,
  exitProject,
  playerCurrentStage,
  teleportToProject,
  teleportToStage,
} from "./player-current-stage"
import { createStageBlueprint, getProjectEntityOfEntity } from "./ui-utils"

const Events = ProtectedEvents

function playErrorSound(player: LuaPlayer) {
  player.play_sound({ path: "utility/cannot_build" })
}
function notifyError(player: LuaPlayer, message: LocalisedString, playSound: boolean) {
  if (playSound) playErrorSound(player)
  player.create_local_flying_text({
    text: message,
    create_at_cursor: true,
  })
}

function goToStageRelative(event: CustomInputEvent, diff: number, ErrorLocale: string) {
  const player = game.get_player(event.player_index)!
  const stage = playerCurrentStage(event.player_index).get()
  if (!stage) return
  const nextStageNum = stage.stageNumber + diff
  const toStage = stage.project.getStage(nextStageNum)
  if (!toStage) {
    return notifyError(player, [ErrorLocale], false)
  }
  teleportToStage(player, toStage)
}

Events.on(CustomInputs.NextStage, (e) => {
  goToStageRelative(e, 1, L_Interaction.NoNextStage)
})

Events.on(CustomInputs.PreviousStage, (e) => {
  goToStageRelative(e, -1, L_Interaction.NoPreviousStage)
})

Events.on(CustomInputs.GoToProjectFirstStage, (e) => {
  const player = game.get_player(e.player_index)!
  const stage = playerCurrentStage(e.player_index).get()
  if (!stage) return
  teleportToStage(player, stage.project.getStage(1)!)
})

Events.on(CustomInputs.GoToProjectLastStage, (e) => {
  const player = game.get_player(e.player_index)!
  const stage = playerCurrentStage(e.player_index).get()
  if (!stage) return
  teleportToStage(player, stage.project.getStage(stage.project.settings.stageCount())!)
})

Events.on(CustomInputs.GoToEntityFirstStage, (e) => {
  const player = game.get_player(e.player_index)!
  const entity = player.selected
  if (!entity) return
  const [stage, projectEntity] = getProjectEntityOfEntity(entity)
  if (!projectEntity) return
  const firstStageNum = projectEntity.firstStage
  const currentStage = stage!.stageNumber
  if (firstStageNum == currentStage) {
    return notifyError(player, [L_Interaction.AlreadyAtFirstStage], false)
  }
  const firstStage = stage!.project.getStage(firstStageNum)
  assert(firstStage, "First stage not found")
  teleportToStage(player, firstStage!)
})

function goToBuildRelative(event: CustomInputEvent, diff: number, ErrorLocale: string) {
  const projects = getAllProjects()
  if (projects.length == 0) return
  let targetIndex: number

  const currentProject = playerCurrentStage(event.player_index).get()?.project
  if (!currentProject) {
    targetIndex = 0
  } else {
    const curIndex = projects.indexOf(currentProject)
    if (curIndex == -1) {
      targetIndex = 0
    } else {
      targetIndex = curIndex + diff
    }
  }

  if (targetIndex < 0 || targetIndex >= projects.length) {
    return notifyError(game.get_player(event.player_index)!, [ErrorLocale], false)
  }
  const nextProject = projects[targetIndex]
  teleportToProject(game.get_player(event.player_index)!, nextProject)
}

Events.on(CustomInputs.NextProject, (e) => {
  goToBuildRelative(e, 1, L_Interaction.NoNextProject)
})

Events.on(CustomInputs.PreviousProject, (e) => {
  goToBuildRelative(e, -1, L_Interaction.NoPreviousProject)
})

Events.on(CustomInputs.ExitProject, (e) => {
  exitProject(game.get_player(e.player_index)!)
})

Events.on(CustomInputs.ReturnToLastProject, (e) => {
  enterLastProject(game.get_player(e.player_index)!)
})

Events.on(CustomInputs.NewStageAtFront, (e) => {
  const player = game.get_player(e.player_index)!
  const project = playerCurrentStage(e.player_index).get()?.project
  if (!project) return
  const stage = project.insertStage(1)
  teleportToStage(player, stage)
})

Events.on(CustomInputs.NewStageAfterCurrent, (e) => {
  const player = game.get_player(e.player_index)!
  const currentStage = playerCurrentStage(e.player_index).get()
  if (!currentStage) return
  const project = currentStage.project
  const stage = project.insertStage(currentStage.stageNumber + 1)
  teleportToStage(player, stage)
})

Events.on(CustomInputs.GetStageBlueprint, (e) => {
  createStageBlueprint(game.get_player(e.player_index)!)
})

Events.on(CustomInputs.GetBlueprintBook, (e) => {
  const project = playerCurrentStage(e.player_index).get()?.project
  const player = game.get_player(e.player_index)
  if (!player || !player.clear_cursor()) return
  if (project) submitProjectBlueprintBookTask(project, player)
})

const toggledCopyTools: Record<string, string> = {
  "copy-paste-tool": Prototypes.StagedCopyTool,
  "cut-paste-tool": Prototypes.StagedCutTool,
  [Prototypes.StagedCopyTool]: "copy-paste-tool",
  [Prototypes.StagedCutTool]: "cut-paste-tool",
}

Events.on(CustomInputs.ToggleStagedCopy, (e) => {
  const player = game.get_player(e.player_index)!
  const cursorStack = player.cursor_stack
  if (!cursorStack?.valid || !cursorStack.valid_for_read) return
  const currentItem = cursorStack.name
  const newName = toggledCopyTools[currentItem]
  if (newName != nil) cursorStack.set_stack(newName)
})
