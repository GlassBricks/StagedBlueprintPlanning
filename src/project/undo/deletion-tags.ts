// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, Tags } from "factorio:runtime"
import { EntityId } from "../../entity/ProjectEntity"
import { DeleteRecord, SavedWire } from "../../entity/undo-record"
import { deserializeEntity, EntityExport, serializeEntity } from "../../import-export/entity"
import type { ProjectId } from "../Project"

export const DeletionTagName = "bp100Deleted"

export interface DeletedEntityTag {
  readonly version: 1
  readonly project: ProjectId
  readonly epoch: number
  readonly id: EntityId
  readonly info: EntityExport
  readonly wires: readonly SavedWire[]
}

export function encodeDeletionTag(project: ProjectId, { epoch, entity, wires }: DeleteRecord): DeletedEntityTag {
  return { version: 1, project, epoch, id: entity.id!, info: serializeEntity(entity), wires }
}

/** Makes the entity from the tag, at the position and direction of `luaEntity`. */
export function readDeletionTag(
  luaEntity: LuaEntity,
  tags: Tags | nil,
): { project: ProjectId; record: DeleteRecord } | nil {
  const tag = tags?.[DeletionTagName] as DeletedEntityTag | nil
  if (!tag || tag.version != 1) return nil

  const { position, direction } = luaEntity
  const entity = deserializeEntity({ ...tag.info, position, direction })
  entity._asMut().id = tag.id
  return { project: tag.project, record: { kind: "delete", epoch: tag.epoch, entity, wires: tag.wires } }
}
