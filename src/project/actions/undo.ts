// Copyright (c) 2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, LuaPlayer, PlayerIndex } from "factorio:runtime"
import { Constants, Prototypes } from "../../constants"
import { getPlayerData, onPlayerDataInitSince } from "../../lib"
import { DelayedEvent } from "../../lib/delayed-event"
import { Migrations } from "../../lib/migration"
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

type UndoFn<T> = (this: void, player: LuaPlayer, data: T) => void

/** @noSelf */
export interface UndoHandler<T> {
  register(player: LuaPlayer, data: T): number

  registerLater(player: LuaPlayer, data: T): void
}

const undoHandlers: Record<string, (this: void, player: LuaPlayer, data: any) => void> = {}

export function UndoHandler<T>(name: string, fn: UndoFn<T>): UndoHandler<T> {
  if (name in undoHandlers) error(`Undo handler already registered: ${name}`)
  undoHandlers[name] = fn

  return {
    register: (player, data) => registerUndo(name, player, data),
    registerLater: (player, data) => registerUndoLater(name, player, data),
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

// Not named "undo": an older save can have a pending event of that name, with other data. Without a handler, it is ignored.
const FutureUndoEvent = DelayedEvent<[player: LuaPlayer, name: string, data: unknown]>(
  "pushModItem",
  ([player, name, data]) => {
    registerUndo(name, player, data)
  },
)

function registerUndoLater(handlerName: string, player: LuaPlayer, data: unknown) {
  FutureUndoEvent([player, handlerName, data])
}

function doUndoEntry(player: LuaPlayer, entry: UndoEntry): void {
  const handler = undoHandlers[entry.handlerName]
  if (!handler) error(`Undo handler not found: ${entry.handlerName}`)
  handler(player, entry.data)
}
function doUndoEntryAtIndex(playerIndex: PlayerIndex, undoIndex: number): void {
  const playerData = getPlayerData(playerIndex)
  const entry = playerData.undoEntries[undoIndex]
  if (!entry) return // ignore
  delete playerData.undoEntries[undoIndex]
  playerData.nextUndoEntryIndex = undoIndex
  const player = game.get_player(playerIndex)!
  assert(player)
  doUndoEntry(player, entry)
}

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

Migrations.to("2.10.6", () => {
  delete storage.futureUndoData
})

// Keeps nextUndoEntryIndex: if it restarted, an undo item from before the update could run a new entry.
Migrations.to($CURRENT_VERSION, () => {
  for (const [, player] of game.players) {
    getPlayerData(player.index).undoEntries = {}
  }
})
