// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LocalisedString } from "factorio:runtime"
import { mock } from "tstl-expect"
import * as notifications from "../../../project/actions/notifications"

export type ShownMessage = [text: LocalisedString, errorSound: boolean]

/** Returns a function that gives the messages that any player was shown so far in this test. */
export function recordMessages(): () => ShownMessage[] {
  const showMessage = mock.onNoSelf(notifications, "showMessage")
  after_test(() => showMessage.reset())
  return () =>
    showMessage.calls.filter(([player]) => player != nil).map(([, { text }, errorSound]) => [text, errorSound])
}
