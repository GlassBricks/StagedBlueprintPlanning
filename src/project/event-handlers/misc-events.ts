import { LuaPlayer, UnitNumber } from "factorio:runtime"
import { BobInserterChangedPositionEvent } from "../../declarations/mods"
import { hasMayHaveModdedGui } from "../../entity/prototype-info"
import { getPlayerData, ProtectedEvents } from "../../lib"
import { isWorldEntityProjectEntity, ProjectEntity } from "../content/ProjectEntity"
import { getStageAtSurface } from "../Project"
import { onSurfaceCleared } from "../stage-operations"
import { withTileEventsDisabled } from "../world/disable-tile-events"
import { getState, luaEntityPossiblyUpdated } from "./shared-state"

const Events = ProtectedEvents

Events.on_chunk_generated((e) => {
  const stage = getStageAtSurface(e.surface.index)
  if (!stage) return
  const entities = e.surface.find_entities_filtered({
    type: ["simple-entity-with-owner", "rail-remnants"],
    area: e.area,
  })
  const { stageNumber, project } = stage

  const worldEdits = stage.getWorldEdits()
  worldEdits.transaction(() => {
    for (const entity of entities) worldEdits.onChunkGeneratedForEntity(entity, stageNumber)
  })

  const status = defines.chunk_generated_status.entities
  for (const stage of project.getAllStages()) {
    const position = e.position
    if (!stage.getSurface().is_chunk_generated(position)) {
      if (stage.getSurface().generate_with_lab_tiles) {
        withTileEventsDisabled(stage.getSurface().build_checkerboard, e.area)
        stage.getSurface().set_chunk_generated_status(position, status)
      } else {
        stage.getSurface().request_to_generate_chunks(position, 1)
      }
    }
  }
})

Events.onInitOrLoad(() => {
  for (const mod of ["bobinserters", "boblogistics"]) {
    if (mod in remote.interfaces) {
      const eventId = remote.call(
        mod,
        "get_changed_position_event_id",
      ) as import("factorio:runtime").CustomEventId<BobInserterChangedPositionEvent>
      Events.on(eventId, (e) => luaEntityPossiblyUpdated(e.entity, nil))
    }
  }
})

Events.on_gui_closed((e) => {
  const entity = e.entity

  const playerData = getPlayerData(e.player_index)
  const oldEntity = playerData.possiblyOpenedModdedEntity
  if (e.gui_type == defines.gui_type.custom && oldEntity && playerData.confirmedModdedEntityOpen) {
    if (oldEntity.original.valid) {
      luaEntityPossiblyUpdated(oldEntity.original, e.player_index)
    } else {
      const foundEntity = oldEntity.surface.find_entities_filtered({
        position: oldEntity.position,
        radius: 0,
        type: oldEntity.type,
        direction: oldEntity.direction,
        limit: 1,
      })[0]
      if (foundEntity != nil) {
        luaEntityPossiblyUpdated(foundEntity, e.player_index)
      }
    }
  }

  playerData.possiblyOpenedModdedEntity = nil

  if (
    entity &&
    entity.valid &&
    hasMayHaveModdedGui(entity.name) &&
    getStageAtSurface(entity.surface.index) != nil &&
    isWorldEntityProjectEntity(entity)
  ) {
    playerData.possiblyOpenedModdedEntity = {
      belt_to_ground_type: nil,
      direction: entity.direction,
      name: entity.name,
      position: entity.position,
      surface: entity.surface,
      type: entity.type,
      original: entity,
    }
  }
})
Events.on_gui_opened((e) => {
  const playerData = getPlayerData(e.player_index)
  if (
    playerData.possiblyOpenedModdedEntity &&
    (e.element || (playerData.confirmedModdedEntityOpen && e.entity == playerData.possiblyOpenedModdedEntity.original))
  ) {
    playerData.confirmedModdedEntityOpen = true
  } else {
    playerData.possiblyOpenedModdedEntity = nil
    playerData.confirmedModdedEntityOpen = nil
  }
})

export function getCurrentlyOpenedModdedGui(player: LuaPlayer): ProjectEntity | nil {
  const playerData = getPlayerData(player.index)
  const entity = playerData.possiblyOpenedModdedEntity
  if (!entity || !playerData.confirmedModdedEntityOpen) return nil
  const stage = getStageAtSurface(entity.surface.index)
  if (!stage) return nil
  const toMatch = entity.original.valid ? entity.original : entity
  return stage.project.content.findCompatibleWithLuaEntity(toMatch, nil, stage.stageNumber)
}

Events.on_surface_cleared((e) => {
  const stage = getStageAtSurface(e.surface_index)
  if (!stage) return
  onSurfaceCleared(stage)
})

Events.on_train_changed_state((e) => {
  if (e.old_state != defines.train_state.no_schedule) return
  const pending = getState().locomotivesPendingAutomatic
  if (!pending) return

  const { train } = e
  const { front_movers, back_movers } = train.locomotives
  let isPending = false
  for (const locomotive of [...front_movers, ...back_movers]) {
    const unitNumber = locomotive.unit_number!
    if (!pending.has(unitNumber)) continue
    pending.delete(unitNumber)
    isPending = true
  }
  if (!isPending) return

  train.manual_mode = true
  train.speed = 0
})

Events.on_object_destroyed((e) => {
  if (e.type != defines.target_type.entity) return
  getState().locomotivesPendingAutomatic?.delete(e.useful_id as UnitNumber)
})
