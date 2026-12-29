// Copyright (c) 2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, LuaPlayer, PlayerIndex } from "factorio:runtime"
import { Constants, Prototypes } from "../../constants"
import { getPlayerData, onPlayerDataInitSince } from "../../lib"
import { DelayedEvent } from "../../lib/delayed-event"
import { Migrations } from "../../lib/migration"
import { notifyUndoRefused } from "./notifications"
import floor = math.floor

interface UndoEntry {
  handlerName: string
  data: unknown
}

declare global {
  interface PlayerData {
    undoEntries: Record<number, UndoEntry>
    nextUndoEntryIndex: number
  }
}
declare const storage: {
  futureUndoData?: LuaMap<number, UndoEntry>
}

onPlayerDataInitSince("0.18.0", (playerData) => {
  playerData.undoEntries = {}
  playerData.nextUndoEntryIndex = 1
})

export interface UndoAction {
  playerIndex: PlayerIndex
  handlerName: string
  data: unknown
}

/** May return false if refused. */
export type UndoFn<T> = (this: void, player: LuaPlayer, data: T) => boolean | void

// export type UndoHandler<T> = (this: void, player: LuaPlayer, data: T) => number
/** @noSelf */
export interface UndoHandler<T> {
  register(player: LuaPlayer, data: T): number

  registerLater(player: LuaPlayer, data: T): void

  createAction(player: PlayerIndex, data: T): UndoAction
}

const undoHandlers: Record<string, UndoFn<any>> = {}

export function UndoHandler<T>(name: string, fn: UndoFn<T>): UndoHandler<T> {
  if (name in undoHandlers) error(`Undo handler already registered: ${name}`)
  undoHandlers[name] = fn

  return {
    register: (player, data) => registerUndo(name, player, data),
    registerLater: (player, data) => registerUndoLater(name, player, data),
    createAction: (playerIndex, data) => ({ playerIndex, handlerName: name, data }),
  }
}

function registerUndo(handlerName: string, player: LuaPlayer, data: unknown) {
  const playerData = getPlayerData(player.index)
  const index = playerData.nextUndoEntryIndex
  const entity = player.surface.create_entity({
    name: "entity-ghost",
    inner_name: Prototypes.UndoReference,
    position: [index, 0],
  })

  if (!entity || !player.mine_entity(entity, true)) {
    error("Failed to make undo reference entity")
  }

  playerData.undoEntries[index] = { handlerName, data }
  playerData.nextUndoEntryIndex = (index % Constants.MAX_UNDO_ENTRIES) + 1

  return index
}

export function registerUndoAction(action: UndoAction): void {
  const player = game.get_player(action.playerIndex)
  if (player) registerUndo(action.handlerName, player, action.data)
}

export function registerUndoActionLater(action: UndoAction): void {
  const player = game.get_player(action.playerIndex)
  if (player) registerUndoLater(action.handlerName, player, action.data)
}

export function registerGroupUndoAction(actions: UndoAction[]): void {
  if (actions.length == 0) return
  if (actions.length == 1) return registerUndoAction(actions[0])
  const playerIndex = actions[0].playerIndex
  assert(
    actions.every((a) => a.playerIndex == playerIndex),
    "All actions must be for the same player",
  )
  registerUndoAction({
    handlerName: "_undoGroup",
    playerIndex,
    data: actions,
  })
}

const FutureUndoEvent = DelayedEvent<[player: LuaPlayer, name: string, data: unknown]>(
  "undo",
  ([player, name, data]) => {
    registerUndo(name, player, data)
  },
)

function registerUndoLater(handlerName: string, player: LuaPlayer, data: unknown) {
  FutureUndoEvent([player, handlerName, data])
}

/** Returns false if any part was refused. */
function doUndoEntry(player: LuaPlayer, entry: UndoEntry): boolean {
  const handler = undoHandlers[entry.handlerName]
  if (!handler) error(`Undo handler not found: ${entry.handlerName}`)
  return handler(player, entry.data) != false
}
function doUndoEntryAtIndex(playerIndex: PlayerIndex, undoIndex: number): void {
  const playerData = getPlayerData(playerIndex)
  const entry = playerData.undoEntries[undoIndex]
  if (!entry) return // ignore
  delete playerData.undoEntries[undoIndex]
  playerData.nextUndoEntryIndex = undoIndex
  const player = game.get_player(playerIndex)!
  assert(player)
  if (!doUndoEntry(player, entry)) notifyUndoRefused(player)
}

UndoHandler("_undoGroup", (player, actions: UndoAction[]) => {
  // for (const action of actions) doUndoEntry(player, action)
  // do actions in reverse
  let refused = false
  for (const i of $range(actions.length, 1, -1)) {
    if (!doUndoEntry(player, actions[i - 1])) refused = true
  }
  return !refused
})

export function onUndoReferenceBuilt(this: void, playerIndex: PlayerIndex, entity: LuaEntity): void {
  const position = entity.position
  entity.destroy()

  const index = position.x
  if (index != floor(index) || position.y != 0) {
    // invalid, ignore
    return
  }
  doUndoEntryAtIndex(playerIndex, index)
}

export function performUndoAction(action: UndoAction): void {
  doUndoEntry(game.get_player(action.playerIndex)!, action)
}

Migrations.to("2.10.6", () => {
  delete storage.futureUndoData
})

// Keeps nextUndoEntryIndex: if it restarted, an undo item from before the update could run a new entry.
Migrations.to($CURRENT_VERSION, () => {
  for (const [, player] of game.players) {
    getPlayerData(player.index).undoEntries = {}
  }
})
