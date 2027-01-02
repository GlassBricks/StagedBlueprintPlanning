// Copyright (c) 2022 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { PlayerIndex } from "factorio:runtime"
import { getPlayerData, onPlayerDataInit } from "../lib"
import { Position } from "../lib/geometry"
import { StageNumber } from "./content/ProjectEntity"
import { Project, ProjectId } from "./Project"
import { projectDeleted } from "./project-list"

export interface ProjectPlayerData {
  lastStage?: StageNumber
  lastPosition?: Position

  moveTargetStage?: StageNumber
}

declare global {
  interface PlayerData {
    projectPlayerData: LuaMap<ProjectId, ProjectPlayerData>
  }
}
onPlayerDataInit((data) => {
  data.projectPlayerData = new LuaMap()
})

projectDeleted.addListener((project) => {
  for (const [, player] of game.players) {
    getPlayerData(player.index).projectPlayerData.delete(project.id)
  }
})
export function getProjectPlayerData(player: PlayerIndex, project: Project): ProjectPlayerData | nil {
  if (!project.valid) return nil
  const map = getPlayerData(player).projectPlayerData
  const id = project.id
  if (!map.has(id)) map.set(id, {})
  return map.get(id)
}
