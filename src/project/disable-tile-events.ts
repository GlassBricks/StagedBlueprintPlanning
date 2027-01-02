// Copyright (c) 2024 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

const script_raised_set_tiles = defines.events.script_raised_set_tiles

/**
 * Temporarily disables the `script_raised_set_tiles` event;
 * This is to improve performance when setting tiles that don't affect a project.
 */
export function withTileEventsDisabled<A extends any[], R>(f: (this: void, ...args: A) => R, ...args: A): R {
  const handler = script.get_event_handler(script_raised_set_tiles)
  script.on_event(script_raised_set_tiles, nil)
  const [success, result] = pcall(f, ...args)
  script.on_event(script_raised_set_tiles, handler)
  if (!success) {
    error(result)
  }
  return result
}
