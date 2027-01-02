// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity } from "factorio:runtime"
import { OnPrototypeInfoLoaded } from "../../entity/prototype-info"
import { forceFlipUnderground } from "../../entity/save-load"
import { ProjectContent } from "../content/ProjectContent"
import { ProjectEntity, StageNumber, UndergroundBeltProjectEntity } from "../content/ProjectEntity"
import { WorldEntityLookup } from "../content/WorldEntityLookup"
import { addStage, type EntityStages, getChangedStages } from "./changed-stages"
import { type PendingUpdate } from "./ProjectTransactions"

/** Underground belts, each with the stages where its type in the world may be wrong. */
export type UndergroundStages = EntityStages<UndergroundBeltProjectEntity>

let maxUndergroundDistance: number
OnPrototypeInfoLoaded.addListener((info) => {
  ;({ maxUndergroundDistance } = info)
})

/**
 * Finds every belt that a changed one could connect to, or that could connect past it, in the changed stages. This can
 * be any belt in line, as an update can both make and break connections.
 */
export function findUndergroundsInLine(
  content: ProjectContent,
  updates: ReadonlyLuaMap<ProjectEntity, PendingUpdate>,
  stageCount: StageNumber,
): UndergroundStages {
  const result: UndergroundStages = new LuaMap()
  for (const [changed, update] of updates) {
    if (!changed.isUndergroundBelt()) continue
    const changedStages = getChangedStages(content, changed, update, stageCount)
    if (changedStages.length == 0) continue
    for (const underground of content.findUndergroundsInLine(changed, maxUndergroundDistance)) {
      for (const stage of changedStages) {
        if (underground.isInStage(stage)) addStage(result, underground, stage)
      }
    }
  }
  return result
}

/**
 * Flips belts of the wrong type, except where that would make a neighbour wrong. Flipping never changes which belts
 * are connected, so one pass is enough. Adds the neighbours that this flips.
 */
export function flipWrongUndergrounds(
  content: ProjectContent,
  undergrounds: UndergroundStages,
  world: WorldEntityLookup,
): void {
  const flippedNeighbors: [UndergroundBeltProjectEntity, StageNumber][] = []
  for (const [entity, stages] of undergrounds) {
    if (!content.hasEntity(entity)) continue
    for (const stage of stages) {
      const worldEntity = world.getWorldEntity(entity, stage)
      if (!worldEntity || worldEntity.belt_to_ground_type == entity.firstValue.type) continue

      const worldNeighbor = worldEntity.underground_belt_neighbour
      const neighbor = worldNeighbor && findUnderground(content, worldNeighbor, stage)
      if (neighbor && worldNeighbor.belt_to_ground_type == neighbor.firstValue.type) continue

      forceFlipUnderground(worldEntity)
      if (neighbor) flippedNeighbors.push([neighbor, stage])
    }
  }
  for (const [neighbor, stage] of flippedNeighbors) addStage(undergrounds, neighbor, stage)
}

/** Flips a belt of the wrong type, even if that makes its neighbour wrong. */
export function forceUndergroundType(
  entity: UndergroundBeltProjectEntity,
  stage: StageNumber,
  world: WorldEntityLookup,
): void {
  const worldEntity = world.getWorldEntity(entity, stage)
  if (worldEntity && worldEntity.belt_to_ground_type != entity.firstValue.type) forceFlipUnderground(worldEntity)
}

function findUnderground(
  content: ProjectContent,
  worldEntity: LuaEntity,
  stage: StageNumber,
): UndergroundBeltProjectEntity | nil {
  const entity = content.findCompatibleWithLuaEntity(worldEntity, nil, stage)
  if (entity?.isUndergroundBelt()) return entity
}
