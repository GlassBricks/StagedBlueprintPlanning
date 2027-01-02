// Copyright (c) 2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, LuaPlayer, SurfaceIndex } from "factorio:runtime"
import expect, { mock } from "tstl-expect"
import { Constants, Prototypes } from "../../../constants"
import { getPlayerData } from "../../../lib"
import { getPlayer } from "../../../lib/test/misc"
import { EntityId } from "../../../project/content/ProjectEntity"
import { UndoRecord } from "../../../project/content/undo-record"
import { _deleteAllProjects, createProject, Project } from "../../../project/Project"
import { getProjectServices } from "../../../project/project-services"
import { pushModItem, takeModItem } from "../../../project/undo/mod-items"
import { clearUndoStacks, pressUndo } from "../../undo-util"

declare const storage: {
  delayedEvents?: Record<number, { name: string; args: unknown }>
}

let player: LuaPlayer
let project: Project
let undone: UndoRecord[]

before_each(() => {
  player = getPlayer()
  clearUndoStacks(player)
  project = createProject("Test", 1)
  undone = []
  mock.on(getProjectServices(project).mutator, "undo", true).invokes((record) => {
    undone.push(record)
    return true
  })
})
after_each(() => {
  _deleteAllProjects()
})

function makeRecord(id: number): UndoRecord {
  return { kind: "last-stage", epoch: 1, entity: id as EntityId, oldLastStage: nil, newLastStage: 1 }
}
function createGhost(x: number, y: number): LuaEntity {
  return player.surface.create_entity({
    name: "entity-ghost",
    inner_name: Prototypes.UndoReference,
    position: { x, y },
  })!
}
function countUndoItems(): number {
  return player.undo_redo_stack.get_undo_item_count()
}

test("one item holds all records, which are undone last to first", () => {
  const records = [makeRecord(1), makeRecord(2)]
  pushModItem(project.id, player.index, records)
  expect(countUndoItems()).toBe(1)

  pressUndo(player)
  expect(undone).toEqual([makeRecord(2), makeRecord(1)])
})

test("items are undone newest first", () => {
  pushModItem(project.id, player.index, [makeRecord(1)])
  pushModItem(project.id, player.index, [makeRecord(2)])

  pressUndo(player)
  pressUndo(player)
  expect(undone).toEqual([makeRecord(2), makeRecord(1)])
})

test("pushes nothing if there are no records", () => {
  pushModItem(project.id, player.index, [])
  expect(countUndoItems()).toBe(0)
})

test("pushes an item after the event", () => {
  pushModItem(project.id, player.index, [makeRecord(1)], true)
  expect(countUndoItems()).toBe(0)
  after_ticks(2, () => {
    expect(countUndoItems()).toBe(1)
    pressUndo(player)
    expect(undone).toEqual([makeRecord(1)])
  })
})

test("undoing an item of a deleted project does nothing", () => {
  pushModItem(project.id, player.index, [makeRecord(1)])
  project.delete()
  pressUndo(player)
  expect(undone).toEqual([])
})

test("each entry can be taken once, and destroys the ghost", () => {
  const index = getPlayerData(player.index).nextUndoEntryIndex
  pushModItem(project.id, player.index, [makeRecord(1)])

  const ghost = createGhost(index, 0)
  expect(takeModItem(player.index, ghost)).toEqual({ project: project.id, records: [makeRecord(1)] })
  expect(ghost.valid).toBe(false)

  const ghost2 = createGhost(index, 0)
  expect(takeModItem(player.index, ghost2)).toBeNil()
  expect(ghost2.valid).toBe(false)
})

test("a ghost at another position has no entry", () => {
  const index = getPlayerData(player.index).nextUndoEntryIndex
  pushModItem(project.id, player.index, [makeRecord(1)])
  expect(takeModItem(player.index, createGhost(index, 1))).toBeNil()
  expect(takeModItem(player.index, createGhost(index + 0.5, 0))).toBeNil()
})

test("the oldest entry is overwritten once there are too many", () => {
  const { undoEntries } = getPlayerData(player.index)
  for (const i of $range(1, Constants.MAX_UNDO_ENTRIES + 1)) pushModItem(project.id, player.index, [makeRecord(i)])

  expect(table_size(undoEntries)).toBe(Constants.MAX_UNDO_ENTRIES)
  pressUndo(player)
  expect(undone).toEqual([makeRecord(Constants.MAX_UNDO_ENTRIES + 1)])
})

test("ignores a pending event from an older version", () => {
  const object = rendering.draw_text({ surface: 1 as SurfaceIndex, target: [0, 0], text: "", color: [0, 0, 0] })
  const [registrationNumber] = script.register_on_object_destroyed(object)
  storage.delayedEvents ??= {}
  storage.delayedEvents[registrationNumber] = { name: "undo", args: [player, "stage move", {}] }
  object.destroy()

  after_ticks(2, () => {
    expect(storage.delayedEvents![registrationNumber]).toBeNil()
    expect(countUndoItems()).toBe(0)
  })
})
