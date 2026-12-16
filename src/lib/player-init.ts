// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { VersionString } from "factorio:common"
import { PlayerIndex } from "factorio:runtime"
import { Mutable } from "./_util"
import { Events } from "./Events"
import { Migrations } from "./migration"

declare const storage: {
  players?: Mutable<GlobalPlayerData>
}

const playerDataInitializers: Array<(data: PlayerData) => void> = []

/**
 * Gets the player's data, initializing it if needed.
 *
 * Other mods may cause player events to be raised before this mod receives on_player_created.
 */
export function getPlayerData(index: PlayerIndex): PlayerData {
  const players = (storage.players ??= {})
  const existing = players[index]
  if (existing) return existing

  if (!game.get_player(index)) error(`Player ${index} does not exist`)
  const data = {} as PlayerData
  players[index] = data
  for (const initialize of playerDataInitializers) initialize(data)
  return data
}

function forAllPlayers(action: (player: PlayerIndex) => void): void {
  for (const [, player] of game.players) action(player.index)
}

/** Registers an initializer for fields of new player data. */
export function onPlayerDataInit(initialize: (data: PlayerData) => void): void {
  playerDataInitializers.push(initialize)
}

/** Like {@link onPlayerDataInit}, but also initializes existing players when migrating from before the given version. */
export function onPlayerDataInitSince(version: VersionString, initialize: (data: PlayerData) => void): void {
  onPlayerDataInit(initialize)
  Migrations.early(version, () => forAllPlayers((index) => initialize(getPlayerData(index))))
}

/**
 * Runs an action for each player: during on_init, on_player_created, and when migrating from before the given version.
 *
 * To initialize player data, use {@link onPlayerDataInitSince} instead.
 */
export function onPlayerInitSince(version: VersionString, action: (player: PlayerIndex) => void): void {
  Migrations.early(version, () => forAllPlayers(action))
  Events.on_init(() => forAllPlayers(action))
  Events.on_player_created((e) => action(e.player_index))
}

Events.on_init(() => {
  storage.players ??= {}
  forAllPlayers(getPlayerData)
})
Events.on_player_created((e) => {
  getPlayerData(e.player_index)
})

const playerRemovedHandlers: Array<(playerIndex: PlayerIndex) => void> = []
// noinspection JSUnusedGlobalSymbols
export function onPlayerRemoved(action: (playerIndex: PlayerIndex) => void): void {
  playerRemovedHandlers.push(action)
}

Events.on_player_removed((e) => {
  const index = e.player_index
  for (const handler of playerRemovedHandlers) {
    handler(index)
  }
  if (storage.players) delete storage.players[index]
})
