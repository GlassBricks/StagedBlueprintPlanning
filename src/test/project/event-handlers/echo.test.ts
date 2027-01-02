// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, PlayerIndex, Tags } from "factorio:runtime"
import expect, { mock } from "tstl-expect"
import { Events } from "../../../lib"
import { Pos } from "../../../lib/geometry"
import { EntityId, newProjectEntity } from "../../../project/content/ProjectEntity"
import { UndoRecord } from "../../../project/content/undo-record"
import { ProjectId } from "../../../project/Project"
import { getProjectServices } from "../../../project/project-services"
import { DeletionTagName, encodeDeletionTag } from "../../../project/undo/deletion-tags"
import { pushModItem } from "../../../project/undo/mod-items"
import { pressUndo } from "../../undo-util"
import { pos, setupEventHandlerTests } from "./_test-setup"

const ctx = setupEventHandlerTests()

function createEntity(name = "iron-chest", innerName?: string): LuaEntity {
  return ctx.getSurface().create_entity({ name, inner_name: innerName, position: pos, force: "player" })!
}
function makeTags(project: ProjectId, entity = newProjectEntity({ name: "iron-chest" }, pos, 0, 1)): Tags {
  return { [DeletionTagName]: encodeDeletionTag(project, { kind: "delete", epoch: 1, entity, wires: [] }) }
}
function raiseBuilt(entity: LuaEntity, tags: Tags): void {
  Events.raiseFakeEventNamed("on_built_entity", {
    player_index: 1 as PlayerIndex,
    entity,
    tags,
    consumed_items: nil!,
  })
}

test("a mod undo item is undone", () => {
  const entity = 7 as EntityId
  const records: UndoRecord[] = [{ kind: "last-stage", epoch: 1, entity, oldLastStage: nil, newLastStage: 1 }]
  pushModItem(ctx.getProject().id, ctx.getPlayer().index, records)
  pressUndo(ctx.getPlayer())
  expect(getProjectServices(ctx.getProject()).mutator.undo).toHaveBeenCalledWith(records[0])
  ctx.setExpectedNumCalls(0)
})

describe("a tagged build", () => {
  const worldEdits = () => ctx.getProject().getWorldEdits()

  before_each(() => {
    worldEdits().onEntityRestored.returns(true)
  })
  after_each(() => {
    mock.reset(worldEdits().onEntityRestored)
  })

  test.each([
    ["on_built_entity", 1],
    ["on_robot_built_entity", nil],
    ["on_space_platform_built_entity", nil],
    ["script_raised_revive", nil],
  ] as const)("restores the entity on %s", (event, player) => {
    const entity = createEntity()
    const deleted = newProjectEntity({ name: "iron-chest" }, pos, 0, 1)
    const tags = makeTags(ctx.getProject().id, deleted)
    Events.raiseFakeEventNamed(event, { entity, tags, player_index: player } as never)

    expect(worldEdits().onEntityRestored).toHaveBeenCalledWith(entity, 1, expect._)
    expect(worldEdits().onEntityRestored.calls[0][2]).toMatchTable({
      kind: "delete",
      epoch: 1,
      entity: { id: deleted.id },
    })
  })

  test("deletes a held entity first", () => {
    worldEdits().onEntityRestored.invokes(() => {
      expect(worldEdits().onEntityDeleted).toHaveBeenCalledWith(expect._, 1)
      return true
    })
    const held = ctx.getSurface().create_entity({ name: "inserter", position: Pos(4.5, 0.5), force: "player" })!
    held.destroy({ raise_destroy: true })
    raiseBuilt(createEntity(), makeTags(ctx.getProject().id))

    expect(worldEdits().onEntityRestored).toHaveBeenCalledTimes(1)
    ctx.setExpectedNumCalls(2)
  })

  test("is an ordinary build if the action refuses it", () => {
    worldEdits().onEntityRestored.returns(false)
    const entity = createEntity()
    raiseBuilt(entity, makeTags(ctx.getProject().id))
    expect(worldEdits().onEntityRestored).toHaveBeenCalledTimes(1)
    expect(worldEdits().onEntityCreated).toHaveBeenCalledWith(entity, 1, 1)
    ctx.setExpectedNumCalls(2)
  })

  test("is an ordinary build if the tag is for another project", () => {
    const entity = createEntity()
    raiseBuilt(entity, makeTags((ctx.getProject().id + 1) as ProjectId))
    expect(worldEdits().onEntityCreated).toHaveBeenCalledWith(entity, 1, 1)
  })

  test("is ignored if it is a ghost", () => {
    raiseBuilt(createEntity("entity-ghost", "iron-chest"), makeTags(ctx.getProject().id))
    ctx.setExpectedNumCalls(0)
  })
})
