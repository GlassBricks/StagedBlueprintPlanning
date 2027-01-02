// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { ProjectEntity, StageNumber } from "../content/ProjectEntity"
import { addStage, type EntityStages } from "./changed-stages"

// Not in `storage`, as these are only used within one tick.
let tick = -1
let diedOnce: EntityStages = new LuaMap()
let diedAgain: EntityStages = new LuaMap()

function clearIfNewTick(): void {
  // Unlike `game.tick`, this also advances while the editor is paused.
  const currentTick = game.ticks_played
  if (currentTick == tick) return
  tick = currentTick
  diedOnce = new LuaMap()
  diedAgain = new LuaMap()
}

export function recordDeath(entity: ProjectEntity, stage: StageNumber): void {
  clearIfNewTick()
  addStage(diedOnce.get(entity)?.has(stage) ? diedAgain : diedOnce, entity, stage)
}

/** Then it can't be built in this tick, as a script that kills it each time would never end. */
export function hasDiedRepeatedly(entity: ProjectEntity, stage: StageNumber): boolean {
  clearIfNewTick()
  return diedAgain.get(entity)?.has(stage) ?? false
}
