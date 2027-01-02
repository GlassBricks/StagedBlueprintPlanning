// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, PlayerIndex, Tags } from "factorio:runtime"
import { Prototypes } from "../../constants"
import { getProjectById } from "../project-list"
import { readDeletionTag } from "../undo/deletion-tags"
import { takeModItem } from "../undo/mod-items"
import { applyUndoRecords } from "../undo/undo-apply"
import { clearToBeFastReplaced } from "./blueprint-paste"
import { getInnerName, getStageAtEntity } from "./shared-state"

/** Handles a build that an undo made, if it carries mod data. Returns false if it is an ordinary build. */
export function tryHandleEcho(entity: LuaEntity, tags: Tags | nil, player: PlayerIndex | nil): boolean {
  if (player && getInnerName(entity) == Prototypes.UndoReference) {
    const item = takeModItem(player, entity)
    const project = item && getProjectById(item.project)
    if (project) applyUndoRecords(project, item.records)
    return true
  }

  const stage = getStageAtEntity(entity)
  const deletion = stage && readDeletionTag(entity, tags)
  if (!deletion || deletion.project != stage.project.id) return false

  // The entity to delete can be in the way.
  clearToBeFastReplaced()
  return stage.getWorldEdits().onEntityRestored(entity, stage.stageNumber, deletion.record)
}
