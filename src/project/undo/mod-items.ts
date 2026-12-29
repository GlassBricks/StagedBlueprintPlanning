// Copyright (c) 2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, PlayerIndex } from "factorio:runtime"
import { Constants, Prototypes } from "../../constants"
import { UndoRecord } from "../../entity/undo-record"
import { getPlayerData, onPlayerDataInitSince } from "../../lib"
import { DelayedEvent } from "../../lib/delayed-event"
import { Migrations } from "../../lib/migration"
import type { Project, ProjectId } from "../Project"

/** What undoing a mod item needs. The project may have been deleted since. */
export interface UndoEntry {
  readonly project: ProjectId
  readonly records: readonly UndoRecord[]
}

declare global {
  interface PlayerData {
    /** By the x position of the ghost in the mod item. */
    undoEntries: Record<number, UndoEntry>
    nextUndoEntryIndex: number
  }
}
declare const storage: {
  futureUndoData?: unknown
}

onPlayerDataInitSince("0.18.0", (playerData) => {
  playerData.undoEntries = {}
  playerData.nextUndoEntryIndex = 1
})

/** Adds an undo item for a gesture that Factorio records nothing for. Does nothing if there are no records. */
export function pushModItem(
  project: Project,
  player: PlayerIndex,
  records: readonly UndoRecord[],
  afterEvent?: boolean,
): void {
  if (records.length == 0) return
  const entry = { project: project.id, records }
  if (afterEvent) PushModItemEvent({ player, entry })
  else pushEntry(player, entry)
}

// Not named "undo": an older save can have a pending event of that name, with other data. It has no handler now.
const PushModItemEvent = DelayedEvent<{ player: PlayerIndex; entry: UndoEntry }>("pushModItem", ({ player, entry }) =>
  pushEntry(player, entry),
)

/** Undoing the item builds the mined ghost again, and its position tells which entry to use. */
function pushEntry(playerIndex: PlayerIndex, entry: UndoEntry): void {
  const player = game.get_player(playerIndex)
  if (!player) return
  const playerData = getPlayerData(playerIndex)
  const index = playerData.nextUndoEntryIndex
  const ghost = player.surface.create_entity({
    name: "entity-ghost",
    inner_name: Prototypes.UndoReference,
    position: [index, 0],
  })
  if (!ghost || !player.mine_entity(ghost, true)) {
    error("Failed to make undo reference entity")
  }

  playerData.undoEntries[index] = entry
  playerData.nextUndoEntryIndex = (index % Constants.MAX_UNDO_ENTRIES) + 1
}

/** Destroys the ghost, and returns its entry, which can't be taken again. */
export function takeModItem(player: PlayerIndex, ghost: LuaEntity): UndoEntry | nil {
  const { x: index, y } = ghost.position
  ghost.destroy()

  const playerData = getPlayerData(player)
  const entry = y == 0 ? playerData.undoEntries[index] : nil
  if (!entry) return nil
  delete playerData.undoEntries[index]
  playerData.nextUndoEntryIndex = index
  return entry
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
