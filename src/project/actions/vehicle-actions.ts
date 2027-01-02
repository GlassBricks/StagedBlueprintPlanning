// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaTrain } from "factorio:runtime"
import { TrainEntity } from "../../entity/Entity"
import { MovableProjectEntity, ProjectEntity, StageNumber } from "../content/ProjectEntity"
import { WorldEntityLookup } from "../content/WorldEntityLookup"
import { ProjectMutator } from "../world/ProjectMutator"

export function resetVehicleLocation(
  mutator: ProjectMutator,
  world: WorldEntityLookup,
  entity: MovableProjectEntity,
): void {
  const stage = entity.firstStage
  const luaEntity = world.getWorldEntity(entity, stage)
  if (!luaEntity) {
    mutator.markDirty(entity, stage)
    return
  }

  const train = luaEntity.train
  if (!train) {
    mutator.markForRebuild(entity, stage)
    return
  }
  // Together, so that all carriages are out of the way before any is built.
  mutator.transaction(() => {
    for (const carriage of train.carriages) {
      const projectEntity = mutator.content.findCompatibleWithLuaEntity(carriage, nil, stage)
      if (projectEntity) mutator.markForRebuild(projectEntity, stage)
    }
  })
}

export function setVehicleLocationHere(
  mutator: ProjectMutator,
  world: WorldEntityLookup,
  entity: MovableProjectEntity,
): void {
  const stage = entity.firstStage
  const luaEntity = world.getWorldEntity(entity, stage)
  if (!luaEntity) return

  const train = luaEntity.train
  if (train) {
    setTrainLocationHere(mutator, train, stage)
  } else {
    mutator.changeEntityPosition(entity, luaEntity.position)
  }
}

function setTrainLocationHere(mutator: ProjectMutator, train: LuaTrain, stage: StageNumber): void {
  for (const luaEntity of train.carriages) {
    const projectEntity = mutator.content.findCompatibleWithLuaEntity(luaEntity, nil, stage)
    if (!projectEntity) continue
    mutator.transaction(() => {
      mutator.changeEntityPosition(projectEntity, luaEntity.position)
      assume<ProjectEntity<TrainEntity>>(projectEntity)
      mutator.setEntityProp(projectEntity, projectEntity.firstStage, "orientation", luaEntity.orientation)
    })
  }
}
