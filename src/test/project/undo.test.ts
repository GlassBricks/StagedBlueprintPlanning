// Copyright (c) 2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { PlayerIndex, SurfaceIndex } from "factorio:runtime"
import expect, { mock, MockNoSelf } from "tstl-expect"
import { getPlayerData } from "../../lib"
import { UndoHandler } from "../../project/actions"
import { pressUndo } from "../undo-util"

declare const storage: {
  delayedEvents?: Record<number, { name: string; args: unknown }>
}

let fn: MockNoSelf<(playerIndex: PlayerIndex, data: string) => void>
const TestUndo = UndoHandler("<undo test>", (player, data: string) => {
  fn?.(player.index, data)
})
before_each(() => {
  fn = mock.fnNoSelf()
})

test("can run undo action", () => {
  const player = game.players[1]
  TestUndo.register(player, "test data")

  pressUndo(player)

  expect(fn).toHaveBeenCalledWith(1, "test data")
})

test("can run multiple undo actions", () => {
  const player = game.players[1]
  TestUndo.register(player, "test data 1")
  TestUndo.register(player, "test data 2")

  pressUndo(player)
  pressUndo(player)

  expect(fn).toHaveBeenNthCalledWith(1, 1, "test data 2")
  expect(fn).toHaveBeenNthCalledWith(2, 1, "test data 1")
})

test("can register future undo actions", () => {
  const player = game.players[1]
  TestUndo.registerLater(player, "test data")
  after_ticks(10, () => {
    pressUndo(player)

    expect(fn).toHaveBeenCalledWith(1, "test data")
  })
})

test("ignores a pending event from an older version", () => {
  const { undoEntries, nextUndoEntryIndex } = getPlayerData(1 as PlayerIndex)
  const numEntries = table_size(undoEntries)

  const object = rendering.draw_text({ surface: 1 as SurfaceIndex, target: [0, 0], text: "", color: [0, 0, 0] })
  const [registrationNumber] = script.register_on_object_destroyed(object)
  storage.delayedEvents ??= {}
  storage.delayedEvents[registrationNumber] = { name: "undo", args: [game.players[1], "stage move", {}] }
  object.destroy()

  after_ticks(2, () => {
    expect(storage.delayedEvents![registrationNumber]).toBeNil()
    expect(table_size(undoEntries)).toBe(numEntries)
    expect(getPlayerData(1 as PlayerIndex).nextUndoEntryIndex).toBe(nextUndoEntryIndex)
  })
})
