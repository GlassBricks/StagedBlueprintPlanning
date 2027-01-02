// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaPlayer } from "factorio:runtime"
import * as mod_gui from "mod-gui"
import { destroy } from "../../lib/factoriojsx"
import { AllProjectsName } from "./gui-constants"

export function closeAllProjects(player: LuaPlayer): void {
  destroy(mod_gui.get_frame_flow(player)[AllProjectsName])
}
