// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, LuaWireConnector } from "factorio:runtime"
import { isEmpty } from "../lib"
import { WorldEntityLookup } from "../project/WorldPresentation"
import { MutableProjectContent, ProjectContent } from "./ProjectContent"
import { ProjectEntity, StageCount, StageNumber } from "./ProjectEntity"
import { findWireConnection, getDirectionalInfo, ProjectWireConnection } from "./wire-connection"

interface WireSourceAndTarget {
  sourceId: defines.wire_connector_id
  target: LuaWireConnector
}

function updateWireConnectionsAtStage(
  content: MutableProjectContent,
  entity: ProjectEntity,
  stage: StageNumber,
  worldEntities: WorldEntityLookup,
): void {
  const luaEntity = worldEntities.getWorldEntity(entity, stage)
  if (!luaEntity) return
  const projectConnections = entity.wireConnections

  const [matchingConnections, extraConnections] = partitionExistingWireConnections(entity, luaEntity, content, stage)
  for (const [extraConnection] of extraConnections) {
    luaEntity.get_wire_connector(extraConnection.sourceId, false)?.disconnect_from(extraConnection.target)
  }

  if (projectConnections) {
    for (const [otherEntity, connections] of projectConnections) {
      const otherLuaEntity = worldEntities.getWorldEntity(otherEntity, stage)
      if (!otherLuaEntity) continue
      for (const connection of connections) {
        if (matchingConnections.has(connection)) continue
        const [, otherId, thisId] = getDirectionalInfo(connection, otherEntity)
        luaEntity.get_wire_connector(thisId, true).connect_to(otherLuaEntity.get_wire_connector(otherId, true))
      }
    }
  }
}

function saveWireConnections(
  content: MutableProjectContent,
  entity: ProjectEntity,
  stage: StageNumber,
  worldEntities: WorldEntityLookup,
): boolean {
  const luaEntity = worldEntities.getWorldEntity(entity, stage)
  if (!luaEntity) return false

  const projectConnections = entity.wireConnections
  const [matchingConnections, extraConnections] = partitionExistingWireConnections(entity, luaEntity, content, stage)

  let hasDiff = !isEmpty(extraConnections)

  if (projectConnections) {
    for (const [otherEntity, connections] of projectConnections) {
      const otherLuaEntity = worldEntities.getWorldEntity(otherEntity, stage)
      if (!otherLuaEntity) continue
      for (const connection of connections) {
        if (!matchingConnections.has(connection)) {
          content.removeWireConnection(connection)
          hasDiff = true
        }
      }
    }
  }

  addWires(content, entity, extraConnections)

  return hasDiff
}

/**
 * Saves the wires that are in the world in any stage. Removes the others, except wires whose ends are never in the world
 * together. Does not update the world.
 */
function saveWiresOfAllStages(
  content: MutableProjectContent,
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

    const [matching, extra] = partitionExistingWireConnections(entity, luaEntity, content, stage)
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
    if (!foundWires.has(connection)) content.removeWireConnection(connection)
  }
  addWires(content, entity, newWires)
}

function addWires(
  content: MutableProjectContent,
  entity: ProjectEntity,
  wires: ReadonlyLuaMap<WireSourceAndTarget, ProjectEntity>,
): void {
  for (const [{ sourceId, target }, otherEntity] of wires) {
    content.addWireConnection({
      fromEntity: entity,
      toEntity: otherEntity,
      fromId: sourceId,
      toId: target.wire_connector_id,
    })
  }
}

function partitionExistingWireConnections(
  entity: ProjectEntity,
  luaEntity: LuaEntity,
  content: ProjectContent,
  stage: StageNumber,
): LuaMultiReturn<
  [
    matchingConnections: LuaMap<ProjectWireConnection, WireSourceAndTarget>,
    extraConnections: LuaMap<WireSourceAndTarget, ProjectEntity>,
  ]
> {
  const matching = new LuaMap<ProjectWireConnection, WireSourceAndTarget>()
  const extra = new LuaMap<WireSourceAndTarget, ProjectEntity>()

  for (const [thisId, point] of pairs(luaEntity.get_wire_connectors(false))) {
    for (const connection of point.connections) {
      const otherLuaEntity = connection.target.owner
      const otherId = connection.target.wire_connector_id
      if (luaEntity == otherLuaEntity && thisId > otherId) {
        // only count connections to self once
        continue
      }
      const otherEntity = content.findCompatibleWithLuaEntity(otherLuaEntity, nil, stage)
      if (!otherEntity) continue
      const matchingConnection = findWireConnection(entity, thisId, otherEntity, otherId)
      const connectionDefinition = {
        sourceId: thisId,
        target: connection.target,
      }
      if (matchingConnection) {
        matching.set(matchingConnection, connectionDefinition)
      } else {
        extra.set(connectionDefinition, otherEntity)
      }
    }
  }
  return $multi(matching, extra)
}

/** Wires between two keys of `entities` that are in the world, but not in the content. */
function findUnsavedWiresBetween(
  content: ProjectContent,
  entities: ReadonlyLuaMap<ProjectEntity>,
  stage: StageNumber,
  worldEntities: WorldEntityLookup,
): ProjectWireConnection[] {
  const result: ProjectWireConnection[] = []
  for (const [entity] of entities) {
    const luaEntity = worldEntities.getWorldEntity(entity, stage)
    if (!luaEntity) continue
    const [, extra] = partitionExistingWireConnections(entity, luaEntity, content, stage)
    for (const [{ sourceId, target }, otherEntity] of extra) {
      // Each wire is found from both ends.
      if (entity.id > otherEntity.id || !entities.has(otherEntity)) continue
      result.push({
        fromEntity: entity,
        fromId: sourceId,
        toEntity: otherEntity,
        toId: target.wire_connector_id,
      })
    }
  }
  return result
}

export { findUnsavedWiresBetween, saveWireConnections, saveWiresOfAllStages, updateWireConnectionsAtStage }

// noinspection JSUnusedGlobalSymbols
export const _mockable = true
