// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity } from "factorio:runtime"
import { ProjectContent } from "../content/ProjectContent"
import { StageNumber, UndergroundBeltProjectEntity } from "../content/ProjectEntity"

export function checkUndergroundPairFlippable(
  content: ProjectContent,
  luaEntity: LuaEntity,
  stage: StageNumber,
): LuaMultiReturn<[neighbor: UndergroundBeltProjectEntity | nil, neighborIsFlippable: boolean]> {
  const existing = content.findCompatibleWithLuaEntity(luaEntity, nil, stage)
  if (!existing) return $multi(nil, true)
  assume<UndergroundBeltProjectEntity>(existing)
  return $multi(existing, existing.firstValue.type != luaEntity.belt_to_ground_type)
}
