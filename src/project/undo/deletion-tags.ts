// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { EntityType } from "factorio:prototype"
import {
  LuaEntity,
  LuaPlayer,
  MapPosition,
  PlayerIndex,
  RemovedEntityUndoRedoAction,
  SurfaceIndex,
  Tags,
  UndoRedoAction,
} from "factorio:runtime"
import { EntityId, isEntityIdTaken } from "../../entity/ProjectEntity"
import { allowOverlapDifferentDirection } from "../../entity/prototype-info"
import { DeleteRecord, SavedBridge, SavedWire } from "../../entity/undo-record"
import { deserializeEntity, EntityExport, serializeEntity } from "../../import-export/entity"
import { isEmpty } from "../../lib"
import { DelayedEvent } from "../../lib/delayed-event"
import { Pos } from "../../lib/geometry"
import type { Project, ProjectId } from "../Project"

export const DeletionTagName = "bp100Deleted"

export interface DeletedEntityTag {
  readonly version: 1
  readonly project: ProjectId
  readonly epoch: number
  readonly id: EntityId
  readonly info: EntityExport
  readonly wires: readonly SavedWire[]
  readonly bridges?: readonly SavedBridge[]
}

interface UntaggedDeletion {
  readonly player: PlayerIndex | nil
  readonly tag: DeletedEntityTag
}

declare const storage: {
  /** By `actionKey`. Set only while an `AttachDeletionTagsEvent` is pending. */
  untaggedDeletions?: LuaMap<string, UntaggedDeletion>
}

export function encodeDeletionTag(
  project: ProjectId,
  { epoch, entity, wires, bridges }: DeleteRecord,
): DeletedEntityTag {
  return { version: 1, project, epoch, id: entity.id, info: serializeEntity(entity), wires, bridges }
}

/** Makes the entity from the tag, in the direction of `luaEntity`. */
export function readDeletionTag(
  luaEntity: LuaEntity,
  tags: Tags | nil,
): { project: ProjectId; record: DeleteRecord } | nil {
  const tag = tags?.[DeletionTagName] as DeletedEntityTag | nil
  if (!tag || tag.version != 1) return nil

  // A blueprint copied from a tagged ghost keeps the tag.
  if (!Pos.equals(luaEntity.position, tag.info.position)) return nil
  // Such a blueprint can also come from another save.
  if (!isEntityIdTaken(tag.id)) return nil

  const entity = deserializeEntity({ ...tag.info, direction: luaEntity.direction }, tag.id)
  const { project, epoch, wires, bridges } = tag
  return { project, record: { kind: "delete", epoch, entity, wires, bridges } }
}

/** Other items can be pushed before the delayed event runs, which can be in the next tick. */
const NumRecentItems = 5

const AttachDeletionTagsEvent = DelayedEvent<nil>("attachDeletionTags", () => {
  for (const player of game.connected_players) attachToItems(player, "undo", NumRecentItems)
  storage.untaggedDeletions = nil
})

/** Adds a tag to the undo action of the deletion, once Factorio has made that action. */
export function tagDeletion(project: Project, player: PlayerIndex | nil, record: DeleteRecord | nil): void {
  // A vehicle's undo action has the position where it was mined, and its record the position where it was built.
  if (!record || record.entity.isMovable()) return
  const { entity } = record
  const surface = project.surfaces.getSurface(entity.firstStage)
  if (!surface) return

  if (!storage.untaggedDeletions) {
    storage.untaggedDeletions = new LuaMap()
    AttachDeletionTagsEvent(nil)
  }
  const key = actionKey(surface.index, entity.firstValue.name, entity.position, entity.direction)
  storage.untaggedDeletions.set(key, { player, tag: encodeDeletionTag(project.id, record) })
}

/** Adds tags to the top item, which an undo or a redo just pushed. */
export function attachDeletionTags(player: PlayerIndex, stack: "undo" | "redo"): void {
  attachToItems(game.get_player(player)!, stack, 1)
}

function attachToItems(player: LuaPlayer, stackName: "undo" | "redo", maxItems: number): void {
  const deletions = storage.untaggedDeletions
  if (!deletions) return

  const stack = player.undo_redo_stack
  const isUndo = stackName == "undo"
  const numItems = isUndo ? stack.get_undo_item_count() : stack.get_redo_item_count()
  for (const itemIndex of $range(1, math.min(maxItems, numItems))) {
    if (isEmpty(deletions)) return
    const actions = isUndo ? stack.get_undo_item(itemIndex) : stack.get_redo_item(itemIndex)
    for (const [actionIndex, action] of ipairs(actions)) {
      const key = getUntaggedDeletionKey(action)
      const deletion = key && deletions.get(key)
      if (!deletion || (deletion.player != nil && deletion.player != player.index)) continue

      if (isUndo) stack.set_undo_tag(itemIndex, actionIndex, DeletionTagName, deletion.tag)
      else stack.set_redo_tag(itemIndex, actionIndex, DeletionTagName, deletion.tag)
      deletions.delete(key)
    }
  }
}

function getUntaggedDeletionKey(action: UndoRedoAction): string | nil {
  if (action.type != "removed-entity" || action.tags?.[DeletionTagName] != nil) return nil
  // Both are absent if the action is no longer valid.
  const { target, surface_index } = action as Partial<RemovedEntityUndoRedoAction>
  return target && surface_index && actionKey(surface_index, target.name, target.position, target.direction ?? 0)
}

/** Uses the direction only where it is needed: a turret's undo action does not have it. */
function actionKey(surface: SurfaceIndex, name: string, { x, y }: MapPosition, direction: defines.direction): string {
  const usesDirection = allowOverlapDifferentDirection.has(prototypes.entity[name].type as EntityType)
  return `${surface}:${x}:${y}:${name}:${usesDirection ? direction : ""}`
}
