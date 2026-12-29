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

export function clearUndoStacks(player: LuaPlayer): void {
  const stack = player.undo_redo_stack
  while (stack.get_undo_item_count() > 0) stack.remove_undo_item(1)
  while (stack.get_redo_item_count() > 0) stack.remove_redo_item(1)
}
