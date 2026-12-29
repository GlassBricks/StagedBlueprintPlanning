// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaPlayer } from "factorio:runtime"

/** Fails if nothing was undone. */
export function pressUndo(player: LuaPlayer): void {
  assert(player.undo_redo_stack.undo(), "Nothing was undone")
}

/** Fails if nothing was redone. */
export function pressRedo(player: LuaPlayer): void {
  assert(player.undo_redo_stack.redo(), "Nothing was redone")
}
