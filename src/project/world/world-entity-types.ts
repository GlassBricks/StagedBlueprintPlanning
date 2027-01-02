// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { HighlightBoxEntity, LuaEntity, LuaRenderObject } from "factorio:runtime"

export interface HighlightTypes {
  errorOutline: HighlightBoxEntity
  errorElsewhereIndicator: LuaRenderObject
  configChangedHighlight: HighlightBoxEntity
  configChangedLaterHighlight: LuaRenderObject
  stageDeleteHighlight: LuaRenderObject
  itemRequestHighlight: LuaRenderObject
  itemRequestHighlightOverlay: LuaRenderObject
  excludedFromBlueprintsHighlight: LuaRenderObject
}

export interface WorldEntityTypes extends HighlightTypes {
  worldOrPreviewEntity: LuaEntity
}
