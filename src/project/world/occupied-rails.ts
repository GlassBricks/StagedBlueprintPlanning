// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, UnitNumber } from "factorio:runtime"
import { railTypes, trainTypes } from "../../entity/prototype-info"
import { getRegisteredProjectEntity, unregisterEntity } from "../../entity/registration"
import { Position } from "../../lib/geometry"
import type { ProjectEntity } from "../content/ProjectEntity"

interface Carriage {
  luaEntity: LuaEntity
  unitNumber: UnitNumber
  projectEntity: ProjectEntity | nil
}

const trainTypeNames = Object.keys(trainTypes)
/** From the middle of a rail to the middle of a carriage on it. Vanilla needs less than half of this. */
const maxCarriageDistance = 12

/**
 * Destroys the rail if a train is on it, with only the carriages that are in its way. Does not delete the carriages from
 * the project.
 *
 * @return The project entities of the destroyed carriages.
 */
export function destroyRailIfOccupied(luaEntity: LuaEntity): ProjectEntity[] {
  if (!railTypes.has(luaEntity.type)) return []
  const carriages = getCarriagesNearestFirst(luaEntity)
  if (carriages.length == 0) return []

  for (const carriage of carriages) {
    if (luaEntity.can_be_destroyed()) break
    destroy(carriage.luaEntity)
  }
  destroy(luaEntity)

  // Factorio itself destroys the carriages on an elevated rail, without an event that tells whose change this was.
  const destroyed = carriages.filter((carriage) => !carriage.luaEntity.valid)
  for (const { unitNumber } of destroyed) unregisterEntity(unitNumber)
  return getProjectEntities(destroyed)
}

/** The project entities of the carriages that are destroyed if the rail is. */
export function findCarriagesOnRail(luaEntity: LuaEntity): ProjectEntity[] {
  if (!railTypes.has(luaEntity.type)) return []
  return getProjectEntities(getCarriagesNearestFirst(luaEntity))
}

function getProjectEntities(carriages: Carriage[]): ProjectEntity[] {
  return carriages.map((carriage) => carriage.projectEntity).filter((entity) => entity != nil)
}

function getCarriagesNearestFirst(rail: LuaEntity): Carriage[] {
  return rail.surface
    .find_entities_filtered({ type: trainTypeNames, position: rail.position, radius: maxCarriageDistance })
    .filter((carriage) => carriage.train!.get_rails().some((other) => other == rail))
    .sort((a, b) => getSquaredDistance(a.position, rail.position) - getSquaredDistance(b.position, rail.position))
    .map((luaEntity) => ({
      luaEntity,
      unitNumber: luaEntity.unit_number!,
      projectEntity: getRegisteredProjectEntity(luaEntity),
    }))
}

function destroy(entity: LuaEntity): void {
  script.raise_script_destroy({ entity })
  entity.destroy()
}

function getSquaredDistance(a: Position, b: Position): number {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2
}
