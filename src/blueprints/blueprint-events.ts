// SPDX-License-Identifier: LGPL-3.0-or-later

import { CustomEventId, LuaEntity, LuaItemStack, PlayerIndex } from "factorio:runtime"
import { Prototypes } from "../constants"

interface StageBlueprintEvent {
  player_index: PlayerIndex
  stack: LuaItemStack
}

interface StageBlueprintSetupEvent extends StageBlueprintEvent {
  mapping: Record<number, LuaEntity>
}

export const onStageBlueprintSetup = prototypes.custom_event[Prototypes.OnStageBlueprintSetup]
  .event_id as CustomEventId<StageBlueprintSetupEvent>
export const onStageBlueprintExport = prototypes.custom_event[Prototypes.OnStageBlueprintExport]
  .event_id as CustomEventId<StageBlueprintEvent>
