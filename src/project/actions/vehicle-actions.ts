// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, LuaTrain } from "factorio:runtime"
import { TrainEntity } from "../../entity/Entity"
import { MovableProjectEntity, ProjectEntity, StageNumber } from "../content/ProjectEntity"
import { WorldEntityLookup } from "../content/WorldEntityLookup"
import { ProjectMutator } from "../world/ProjectMutator"

export interface VehicleContext {
  readonly mutator: ProjectMutator
  readonly world: WorldEntityLookup
  addNewEntity(entity: LuaEntity, stage: StageNumber): ProjectEntity | nil
}

export function resetVehicleLocation(ctx: VehicleContext, entity: MovableProjectEntity): void {
  const stage = entity.firstStage
  const luaEntity = ctx.world.getWorldEntity(entity, stage)
  if (!luaEntity) {
    ctx.mutator.markDirty(entity, stage)
    return
  }

  const train = luaEntity.train
  if (!train) {
    ctx.mutator.markForRebuild(entity, stage)
    return
  }
  // Together, so that all carriages are out of the way before any is built.
  ctx.mutator.transaction(() => {
    for (const carriage of train.carriages) {
      const projectEntity = ctx.mutator.content.findCompatibleWithLuaEntity(carriage, nil, stage)
      if (projectEntity) ctx.mutator.markForRebuild(projectEntity, stage)
    }
  })
}

export function setVehicleLocationHere(ctx: VehicleContext, entity: MovableProjectEntity): void {
  const stage = entity.firstStage
  const luaEntity = ctx.world.getWorldEntity(entity, stage)
  if (!luaEntity) return

  const train = luaEntity.train
  if (train) {
    setTrainLocationHere(ctx, train, stage)
  } else {
    ctx.mutator.changeEntityPosition(entity, luaEntity.position)
  }
}

function setTrainLocationHere(ctx: VehicleContext, train: LuaTrain, stage: StageNumber): void {
  for (const luaEntity of train.carriages) {
    const projectEntity = ctx.mutator.content.findCompatibleWithLuaEntity(luaEntity, nil, stage)
    if (!projectEntity) {
      ctx.addNewEntity(luaEntity, stage)
      continue
    }
    ctx.mutator.transaction(() => {
      ctx.mutator.changeEntityPosition(projectEntity, luaEntity.position)
      assume<ProjectEntity<TrainEntity>>(projectEntity)
      ctx.mutator.setEntityProp(projectEntity, projectEntity.firstStage, "orientation", luaEntity.orientation)
    })
  }
}
