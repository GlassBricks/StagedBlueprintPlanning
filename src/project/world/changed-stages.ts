// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { ProjectContent } from "../content/ProjectContent"
import { ProjectEntity, StageNumber } from "../content/ProjectEntity"
import { type PendingUpdate } from "./ProjectTransactions"

export type EntityStages<T extends ProjectEntity = ProjectEntity> = LuaMap<T, LuaSet<StageNumber>>

export function addStage<T extends ProjectEntity>(entityStages: EntityStages<T>, entity: T, stage: StageNumber): void {
  let stages = entityStages.get(entity)
  if (!stages) {
    stages = new LuaSet()
    entityStages.set(entity, stages)
  }
  stages.add(stage)
}

/** All stages where the update changes the world, including those where the entity is removed. */
export function getChangedStages(
  content: ProjectContent,
  entity: ProjectEntity,
  update: PendingUpdate,
  stageCount: StageNumber,
): StageNumber[] {
  const result: StageNumber[] = []
  const isDeleted = !content.hasEntity(entity)
  for (const stage of $range(1, stageCount)) {
    const isRemoved = update.lastStageChanged && entity.isPastLastStage(stage)
    if (isDeleted || isRemoved || isOutdatedAt(update, stage)) result.push(stage)
  }
  return result
}

function isOutdatedAt(update: PendingUpdate, stage: StageNumber): boolean {
  const startStage = getFirstOutdatedStage(update)
  return (startStage != nil && startStage <= stage) || !!update.marks?.has(stage)
}

/** Ignores marks. Nil if no stage of the entity is out of date. The stage can be past its last stage. */
export function getFirstOutdatedStage({ added, minChangedStage, oldLastStage }: PendingUpdate): StageNumber | nil {
  if (added) return 1
  const firstNewStage = oldLastStage && oldLastStage + 1
  if (!minChangedStage || !firstNewStage) return minChangedStage ?? firstNewStage
  return math.min(minChangedStage, firstNewStage)
}
