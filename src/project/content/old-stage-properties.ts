// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, LuaRenderObject } from "factorio:runtime"
import { isEmpty } from "../../lib"
import type { InternalProjectEntity, StageNumber, StageProperties } from "./ProjectEntity"

type OldStageProperties = Record<string, Record<StageNumber, LuaEntity | LuaRenderObject>>

/** Releases before 2.14 kept highlights in `stageProperties`. Destroys and removes them. */
export function removeOldHighlights(entity: InternalProjectEntity): void {
  const { stageProperties } = entity
  if (!stageProperties) return
  const currentKeys: string[] = keys<StageProperties>()
  for (const [key, byStage] of pairs(stageProperties as unknown as OldStageProperties)) {
    if (currentKeys.includes(key)) continue
    for (const [, highlight] of pairs(byStage)) {
      if (highlight.valid) highlight.destroy()
    }
    delete (stageProperties as unknown as OldStageProperties)[key]
  }
  if (isEmpty(stageProperties)) delete entity.stageProperties
}
