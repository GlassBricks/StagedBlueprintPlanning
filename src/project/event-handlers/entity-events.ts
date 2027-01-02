import { LuaEntity, Tags, UnitNumber } from "factorio:runtime"
import { ProtectedEvents } from "../../lib"
import { attachDeletionTags } from "../undo/deletion-tags"
import { applyFromFactorioUndoAction } from "../undo/undo-apply"
import { clearToBeFastReplaced } from "./blueprint-paste"
import { tryHandleEcho } from "./echo"
import {
  getStageAtEntity,
  luaEntityCreated,
  luaEntityDeleted,
  luaEntityDestroyedByScript,
  luaEntityDied,
  luaEntityMarkedForUpgrade,
  luaEntityPossiblyUpdated,
  luaEntityRotated,
  maybeDestroyObjectForStage,
  trackIfPendingAutomatic,
} from "./shared-state"
import { handleTileMined } from "./tile-events"

import "./tile-events"

const Events = ProtectedEvents
const modName = script.mod_name

Events.script_raised_built((e) => {
  if (e.mod_name != modName) {
    luaEntityCreated(e.entity, nil)
  } else if (getStageAtEntity(e.entity)) {
    trackIfPendingAutomatic(e.entity)
  }
})

function ghostRevived({ entity, tags }: { entity: LuaEntity; tags?: Tags }): void {
  if (!tryHandleEcho(entity, tags, nil)) luaEntityCreated(entity, nil)
}
Events.on_robot_built_entity(ghostRevived)
Events.on_space_platform_built_entity(ghostRevived)
Events.script_raised_revive(ghostRevived)

Events.script_raised_destroy((e) => {
  if (e.mod_name != modName) {
    const entity = e.entity
    if (entity.type == "deconstructible-tile-proxy") {
      const entityPos = entity.position
      const position = {
        x: entityPos.x - 0.5,
        y: entityPos.y - 0.5,
      }
      if (handleTileMined(entity.surface_index, [{ position }])) {
        if (entity.valid) entity.destroy()
      }
    } else {
      luaEntityDestroyedByScript(entity)
    }
  }
})
Events.on_undo_applied((e) => {
  clearToBeFastReplaced()
  attachDeletionTags(e.player_index, "redo")
  applyFromFactorioUndoAction(e.actions, e.player_index)
})
Events.on_redo_applied((e) => {
  clearToBeFastReplaced()
  attachDeletionTags(e.player_index, "undo")
  applyFromFactorioUndoAction(e.actions, e.player_index)
})
Events.registerEarly(defines.events.on_object_destroyed, (e) => {
  if (e.type != defines.target_type.entity) return
  maybeDestroyObjectForStage(e.useful_id as UnitNumber)
})

Events.on_robot_mined_entity((e) => luaEntityDeleted(e.entity))
Events.on_space_platform_mined_entity((e) => luaEntityDeleted(e.entity))

Events.on_entity_died((e) => luaEntityDied(e.entity))

Events.on_entity_settings_pasted((e) => luaEntityPossiblyUpdated(e.destination, e.player_index))
Events.on_gui_closed((e) => {
  if (e.entity) luaEntityPossiblyUpdated(e.entity, e.player_index)
})
Events.on_player_fast_transferred((e) => luaEntityPossiblyUpdated(e.entity, e.player_index))
Events.on_player_dropped_item((e) => luaEntityPossiblyUpdated(e.entity, e.player_index))
Events.on_player_dropped_item_into_entity((e) => luaEntityPossiblyUpdated(e.entity, e.player_index))
Events.on_player_flipped_entity((e) => luaEntityPossiblyUpdated(e.entity, e.player_index))

Events.on_player_rotated_entity((e) => luaEntityRotated(e.entity, e.previous_direction, e.player_index))

Events.on_marked_for_upgrade((e) => luaEntityMarkedForUpgrade(e.entity, e.player_index))
