// Copyright (c) 2024 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaPlayer } from "factorio:runtime"
import { takeStageBlueprint } from "../blueprints/blueprint-creation"
import { L_Interaction } from "../locale"
import { playerCurrentStage } from "./player-current-stage"

export function createStageBlueprint(player: LuaPlayer): void {
  const stage = playerCurrentStage(player.index).get()
  if (!stage) return
  if (!player.clear_cursor() || !player.cursor_stack) return
  const successful = takeStageBlueprint(stage, player)
  if (!successful) {
    player.create_local_flying_text({
      text: [L_Interaction.BlueprintEmpty],
      create_at_cursor: true,
    })
    return
  }
}
