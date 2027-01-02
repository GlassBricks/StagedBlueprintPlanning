// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { isEmpty } from "../../lib"
import { ContentMutator } from "../content/ContentMutator"
import { ProjectEntity, StageCount, StageNumber } from "../content/ProjectEntity"
import { ProjectWireConnection } from "../content/wire-connection"
import { WorldEntityLookup } from "../content/WorldEntityLookup"
import { partitionExistingWireConnections, WireSourceAndTarget } from "../world/wires"

/** Must be in a transaction. */
export function saveWireConnections(
  mutator: ContentMutator,
  entity: ProjectEntity,
  stage: StageNumber,
  worldEntities: WorldEntityLookup,
): boolean {
  const luaEntity = worldEntities.getWorldEntity(entity, stage)
  if (!luaEntity) return false

  const projectConnections = entity.wireConnections
  const [matchingConnections, extraConnections] = partitionExistingWireConnections(
    entity,
    luaEntity,
    mutator.content,
    stage,
  )

  let hasDiff = !isEmpty(extraConnections)

  if (projectConnections) {
    for (const [otherEntity, connections] of projectConnections) {
      const otherLuaEntity = worldEntities.getWorldEntity(otherEntity, stage)
      if (!otherLuaEntity) continue
      for (const connection of connections) {
        if (!matchingConnections.has(connection)) {
          mutator.removeWireConnection(connection)
          hasDiff = true
        }
      }
    }
  }

  addWires(mutator, entity, extraConnections)

  return hasDiff
}

/**
 * Saves the wires that are in the world in any stage. Removes the others, except wires whose ends are never in the world
 * together. Must be in a transaction.
 */
export function saveWiresOfAllStages(
  mutator: ContentMutator,
  entity: ProjectEntity,
  stageCount: StageCount,
  worldEntities: WorldEntityLookup,
): void {
  const foundWires = new LuaSet<ProjectWireConnection>()
  const missingWires = new LuaSet<ProjectWireConnection>()
  const newWires = new LuaMap<WireSourceAndTarget, ProjectEntity>()
  const projectConnections = entity.wireConnections

  for (const stage of $range(entity.firstStage, entity.lastStageWith(stageCount))) {
    const luaEntity = worldEntities.getWorldEntity(entity, stage)
    if (!luaEntity) continue

    const [matching, extra] = partitionExistingWireConnections(entity, luaEntity, mutator.content, stage)
    for (const [definition, otherEntity] of extra) newWires.set(definition, otherEntity)

    for (const [otherEntity, connections] of projectConnections ?? new LuaMap()) {
      if (!worldEntities.getWorldEntity(otherEntity, stage)) continue
      for (const connection of connections) {
        if (matching.has(connection)) foundWires.add(connection)
        else missingWires.add(connection)
      }
    }
  }

  for (const connection of missingWires) {
    if (!foundWires.has(connection)) mutator.removeWireConnection(connection)
  }
  addWires(mutator, entity, newWires)
}

function addWires(
  mutator: ContentMutator,
  entity: ProjectEntity,
  wires: ReadonlyLuaMap<WireSourceAndTarget, ProjectEntity>,
): void {
  for (const [{ sourceId, target }, otherEntity] of wires) {
    mutator.addWireConnection({
      fromEntity: entity,
      toEntity: otherEntity,
      fromId: sourceId,
      toId: target.wire_connector_id,
    })
  }
}
