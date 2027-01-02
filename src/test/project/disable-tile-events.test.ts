// Copyright (c) 2024 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect, { mock } from "tstl-expect"
import { withTileEventsDisabled } from "../../project/disable-tile-events"

test("calls function with tile events disabled", () => {
  const oldHandler = script.get_event_handler(defines.events.script_raised_set_tiles)
  expect(oldHandler).toBeAny()
  const fn = mock.fnNoSelf((..._args: number[]) => {
    expect(script.get_event_handler(defines.events.script_raised_set_tiles)).toBeNil()
  })
  withTileEventsDisabled(fn, 1, 2, 3)
  expect(script.get_event_handler(defines.events.script_raised_set_tiles)).toBe(oldHandler)
  expect(fn).toHaveBeenCalledWith(1, 2, 3)
})
