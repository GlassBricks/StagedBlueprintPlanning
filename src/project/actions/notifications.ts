// Copyright (c) 2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { Color, ColorArray, LocalisedString, LuaPlayer, LuaSurface, PlayerIndex } from "factorio:runtime"
import { L_Game } from "../../constants"
import { assertNever } from "../../lib"
import { Position } from "../../lib/geometry"
import { L_Interaction } from "../../locale"
import { StageMoveResult } from "../content/ContentMutator"
import { ProjectEntity } from "../content/ProjectEntity"
import { EntityUpdateResult } from "./entity-update-result"

type FlyingText = Parameters<LuaPlayer["create_local_flying_text"]>[0]

/** Everything that this file shows or plays goes through here, so that tests can check it. */
export function showMessage(playerIndex: PlayerIndex | nil, flyingText: FlyingText, errorSound: boolean): void {
  const player = playerIndex && game.get_player(playerIndex)
  if (!player) return
  player.create_local_flying_text(flyingText)
  if (errorSound) player.play_sound({ path: "utility/cannot_build" })
}

export function createNotification(
  entity: ProjectEntity,
  playerIndex: PlayerIndex | nil,
  message: LocalisedString,
  errorSound: boolean,
): void {
  showMessage(playerIndex, { text: message, position: entity.position }, errorSound)
}

export function notifyMovedFromStage(
  entity: ProjectEntity,
  oldStageName: LocalisedString,
  playerIndex: PlayerIndex | nil,
): void {
  createNotification(entity, playerIndex, [L_Interaction.EntityMovedFromStage, oldStageName], false)
}

export function createIndicator(
  entity: { position: Position; surface?: LuaSurface },
  playerIndex: PlayerIndex | nil,
  text: string,
  color: Color | ColorArray,
): void {
  const { x, y } = entity.position
  showMessage(playerIndex, { text, color, position: { x, y: y - 0.5 }, speed: 0.2, time_to_live: 60 }, false)
}

export function notifyIfUpdateError(
  result: EntityUpdateResult,
  entity: ProjectEntity,
  byPlayer: PlayerIndex | nil,
): void {
  if (result == "no-change" || result == "updated") return
  if (result == "cannot-rotate") {
    createNotification(entity, byPlayer, [L_Game.CantBeRotated], true)
  } else if (result == "cannot-upgrade-changed-pair") {
    createNotification(entity, byPlayer, [L_Interaction.CannotUpgradeUndergroundChangedPair], true)
  } else {
    assertNever(result)
  }
}

export function notifyIfMoveError(result: StageMoveResult, entity: ProjectEntity, byPlayer: PlayerIndex | nil): void {
  if (
    result == StageMoveResult.Updated ||
    result == StageMoveResult.NoChange ||
    result == StageMoveResult.EntityIsPersistent
  )
    return

  if (result == StageMoveResult.CannotMovePastLastStage) {
    createNotification(entity, byPlayer, [L_Interaction.CannotMovePastLastStage], true)
  } else if (result == StageMoveResult.CannotMoveBeforeFirstStage) {
    createNotification(entity, byPlayer, [L_Interaction.CannotDeleteBeforeFirstStage], true)
  } else if (result == StageMoveResult.IntersectsAnotherEntity) {
    createNotification(entity, byPlayer, [L_Interaction.MoveWillIntersectAnotherEntity], true)
  } else {
    assertNever(result)
  }
}
