// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { ProjectContent } from "../content/ProjectContent"
import { ProjectEntity, StageNumber } from "../content/ProjectEntity"
import { ProjectWireConnection } from "../content/wire-connection"
import { WorldEntityLookup } from "../content/WorldEntityLookup"
import { addStage, type EntityStages, getChangedStages } from "./changed-stages"
import { type PendingUpdate } from "./ProjectTransactions"
import { findUnsavedWires } from "./wires"

/** By stage, the neighbours of the poles that are removed there. */
export type RemovedPoleNeighbors = LuaMap<StageNumber, LuaSet<ProjectEntity>>

type EntityUpdates = ReadonlyLuaMap<ProjectEntity, PendingUpdate>

export function isPole(entity: ProjectEntity): boolean {
  return entity.getType() == "electric-pole"
}

/** The stages that the pole left, but where it is still in the world. */
export function findStagesToRemovePoleFrom(
  pole: ProjectEntity,
  stageCount: StageNumber,
  world: WorldEntityLookup,
): StageNumber[] {
  const result: StageNumber[] = []
  for (const stage of $range(1, stageCount)) {
    if (!pole.isInStage(stage) && world.getWorldEntity(pole, stage)) result.push(stage)
  }
  return result
}

/** Call before the poles are removed from the stages that they left. */
export function findNeighborsOfRemovedPoles(
  content: ProjectContent,
  updates: EntityUpdates,
  stageCount: StageNumber,
  world: WorldEntityLookup,
): RemovedPoleNeighbors {
  const result: RemovedPoleNeighbors = new LuaMap()
  for (const [pole, { deletion }] of updates) {
    if (!isPole(pole)) continue
    if (content.hasEntity(pole)) {
      for (const stage of findStagesToRemovePoleFrom(pole, stageCount, world)) {
        for (const [neighbor] of pole.wireConnections ?? new LuaMap()) addNeighbor(result, stage, neighbor)
      }
    } else if (deletion) {
      for (const [, neighborId] of deletion.wires) {
        const neighbor = content.findById(neighborId)
        if (!neighbor) continue
        for (const stage of $range(1, stageCount)) addNeighbor(result, stage, neighbor)
      }
    }
  }
  return result
}

function addNeighbor(neighbors: RemovedPoleNeighbors, stage: StageNumber, neighbor: ProjectEntity): void {
  let atStage = neighbors.get(stage)
  if (!atStage) {
    atStage = new LuaSet()
    neighbors.set(stage, atStage)
  }
  atStage.add(neighbor)
}

/** Finds the wires that Factorio makes between two neighbours of a removed pole. Call after the poles are removed. */
export function findBridges(
  content: ProjectContent,
  removedPoleNeighbors: RemovedPoleNeighbors,
  world: WorldEntityLookup,
): ProjectWireConnection[] {
  const result: ProjectWireConnection[] = []
  for (const [stage, neighbors] of removedPoleNeighbors) {
    for (const neighbor of neighbors) {
      for (const wire of findUnsavedWires(content, neighbor, stage, world)) {
        if (neighbors.has(wire.toEntity)) result.push(wire)
      }
    }
  }
  return result
}

/** Finds the entities that can have bridges that should not be saved, as a pole next to them was rebuilt. */
export function findNeighborsWithUnsavedBridges(
  content: ProjectContent,
  updates: EntityUpdates,
  stageCount: StageNumber,
): EntityStages {
  const result: EntityStages = new LuaMap()
  for (const [pole, update] of updates) {
    if (update.added || !isPole(pole) || !content.hasEntity(pole) || !pole.wireConnections) continue
    for (const stage of getChangedStages(content, pole, update, stageCount)) {
      for (const [neighbor] of pole.wireConnections) {
        if (neighbor.isInStage(stage)) addStage(result, neighbor, stage)
      }
    }
  }
  return result
}
