import { LuaEntity, LuaSurface, PlayerIndex, UnitNumber } from "factorio:runtime"
import { isWorldEntityProjectEntity } from "../../entity/ProjectEntity"
import { isPreviewEntity } from "../../entity/prototype-info"
import { getRegisteredProjectEntityFromUnitNumber, getStageFromUnitNumber } from "../../entity/registration"
import { UndoRecord } from "../../entity/undo-record"
import { ProtectedEvents } from "../../lib"
import { Migrations } from "../../lib/migration"
import { Project, Stage } from "../Project"
import { getStageAtSurface } from "../project-refs"
import { tagDeletion } from "../undo/deletion-tags"
import { setToBeFastReplaced, tryFastReplace, tryHoldUpgrade } from "./blueprint-paste"

const Events = ProtectedEvents

export interface EventHandlerState {
  lastPreBuild?: {
    event: import("factorio:runtime").OnPreBuildEvent
    item: string | nil
    surface: LuaSurface
  }

  preMinedItemCalled?: boolean

  /** Collected until the event for the selected area, which comes after those for its entities. */
  filteredStageMoves?: {
    readonly project: Project
    readonly player: PlayerIndex
    readonly records: UndoRecord[]
  }

  locomotivesPendingAutomatic?: LuaSet<UnitNumber>
}

let state: EventHandlerState

declare global {
  interface PlayerData {
    lastWireAffectedEntity?: LuaEntity
    possiblyOpenedModdedEntity?: import("../../entity/Entity").LuaEntityInfo & {
      original: LuaEntity
    }
    confirmedModdedEntityOpen?: true
  }
}
declare const storage: {
  worldListenerState: EventHandlerState
}
Events.on_init(() => {
  state = storage.worldListenerState = {}
})
Events.on_load(() => {
  state = storage.worldListenerState
})

Migrations.to($CURRENT_VERSION, () => {
  delete (state as { accumulatedUndoActions?: unknown }).accumulatedUndoActions
})

export function getState(): EventHandlerState {
  return state
}

export function getStageAtEntity(entity: LuaEntity): Stage | nil {
  if (entity.valid && isWorldEntityProjectEntity(entity)) {
    return getStageAtSurface(entity.surface_index)
  }
}

export function getStageAtEntityOrPreview(entity: LuaEntity): Stage | nil {
  if (entity.valid && (isWorldEntityProjectEntity(entity) || isPreviewEntity(entity))) {
    return getStageAtSurface(entity.surface_index)
  }
}

export function getInnerName(entity: LuaEntity): string {
  if (entity.type == "entity-ghost") return entity.ghost_name
  return entity.name
}

/**
 * The game switches a train built with a schedule to automatic: in the same tick, or only once its requested fuel is
 * delivered. Setting `manual_mode` before then does not prevent it, so on_train_changed_state reverts it afterwards.
 */
export function trackIfPendingAutomatic(entity: LuaEntity): void {
  if (entity.type != "locomotive" || entity.train?.schedule == nil) return
  const pending = (state.locomotivesPendingAutomatic ??= new LuaSet())
  pending.add(entity.unit_number!)
}

export function luaEntityCreated(entity: LuaEntity, player: PlayerIndex | nil): void {
  if (!entity.valid) return
  const stage = getStageAtSurface(entity.surface_index)
  if (!stage) return
  if (isWorldEntityProjectEntity(entity)) {
    trackIfPendingAutomatic(entity)
    if (tryFastReplace(entity, stage, player)) return
    stage.getActions().onEntityCreated(entity, stage.stageNumber, player)
  }
}

export function luaEntityDeleted(entity: LuaEntity): void {
  const stage = getStageAtEntity(entity)
  if (stage) tagDeletion(stage.project, nil, stage.getActions().onEntityDeleted(entity, stage.stageNumber))
}

export function luaEntityDestroyedByScript(entity: LuaEntity): void {
  const stage = getStageAtEntity(entity)
  if (stage) setToBeFastReplaced(entity, stage, nil)
}

export function luaEntityPossiblyUpdated(entity: LuaEntity, player: PlayerIndex | nil): void {
  const stage = getStageAtEntity(entity)
  if (stage) stage.getActions().onEntityPossiblyUpdated(entity, stage.stageNumber, nil, player)
}

export function luaEntityMarkedForUpgrade(entity: LuaEntity, player: PlayerIndex | nil): void {
  const stage = getStageAtEntity(entity)
  if (!stage || tryHoldUpgrade(entity, stage, player)) return
  stage.getActions().onEntityMarkedForUpgrade(entity, stage.stageNumber, player)
}

export function luaEntityDied(entity: LuaEntity): void {
  const stage = getStageAtEntity(entity)
  if (stage) stage.getActions().onEntityDied(entity, stage.stageNumber)
}

export function luaEntityRotated(
  entity: LuaEntity,
  previousDirection: defines.direction,
  player: PlayerIndex | nil,
): void {
  if (!entity.valid) return
  const stage = getStageAtSurface(entity.surface_index)
  if (!stage) return
  if (isWorldEntityProjectEntity(entity)) {
    stage.getActions().onEntityRotated(entity, stage.stageNumber, previousDirection, player)
    return
  }
  if (isPreviewEntity(entity)) {
    entity.direction = previousDirection
    return
  }
  // An entity-ghost underground belt can pair with a real (mod-tracked) underground belt. Rotating
  // the ghost also flips the real pair in the world, but the engine raises the rotate event only for
  // the ghost. Re-sync the real pair so the mod records the flip.
  if (entity.type == "entity-ghost" && entity.ghost_type == "underground-belt") {
    const pair = entity.underground_belt_neighbour
    if (pair && isWorldEntityProjectEntity(pair)) {
      stage.getActions().onEntityRotated(pair, stage.stageNumber, pair.direction, player)
    }
  }
}

export const checkForEntityUpdates = luaEntityPossiblyUpdated

export function checkForCircuitWireUpdates(entity: LuaEntity, byPlayer: PlayerIndex | nil): void {
  const stage = getStageAtEntity(entity)
  if (stage) {
    stage.getActions().onWiresPossiblyUpdated(entity, stage.stageNumber, byPlayer)
  }
}

export function _resetState(): void {
  for (const [k] of pairs(state)) {
    state[k] = nil!
  }
}

export function _assertInValidState(): void {
  state.lastPreBuild = nil
  for (const [k, v] of pairs(state)) {
    state[k] = nil!
    assert(!v, `${k} was not cleaned up`)
  }
}

export function maybeDestroyObjectForStage(unitNumber: UnitNumber): void {
  const entity = getRegisteredProjectEntityFromUnitNumber(unitNumber)
  if (!entity) return
  const surfaceIndex = getStageFromUnitNumber(unitNumber)
  if (!surfaceIndex) return
  const stage = getStageAtSurface(surfaceIndex)
  if (!stage) return
  stage.project.getActions().maybeDeleteProjectEntity(entity, stage.stageNumber)
}
