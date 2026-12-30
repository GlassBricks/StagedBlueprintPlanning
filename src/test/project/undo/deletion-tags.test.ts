// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { AnyBasic, LuaEntity, Tags } from "factorio:runtime"
import expect from "tstl-expect"
import { InserterEntity } from "../../../entity/Entity"
import { EntityId, newProjectEntity, ProjectEntity } from "../../../entity/ProjectEntity"
import { DeleteRecord } from "../../../entity/undo-record"
import { Pos } from "../../../lib/geometry"
import { ProjectId } from "../../../project/Project"
import { DeletionTagName, encodeDeletionTag, readDeletionTag } from "../../../project/undo/deletion-tags"
import { newNilPlaceholder } from "../../../utils/diff-value"
import { simpleInsertPlan } from "../../entity/entity-util"
import { setupTestSurfaces } from "../Project-mock"

const surfaces = setupTestSurfaces(1)
const pos = Pos(10.5, 10.5)

describe("encoding a deletion", () => {
  function createInserter(): LuaEntity {
    return surfaces[0].create_entity({
      name: "inserter",
      position: pos,
      direction: defines.direction.east,
      force: "player",
    })!
  }

  /** Factorio changes some tables when it stores a tag. */
  function throughUndoStack(tag: unknown): Tags {
    const player = game.players[1]
    createInserter().destroy({ player, undo_index: 0 })
    const stack = player.undo_redo_stack
    stack.set_undo_tag(1, 1, DeletionTagName, tag as AnyBasic)
    const tags = stack.get_undo_tags(1, 1)
    stack.remove_undo_item(1)
    return tags
  }

  test("reads back the same entity and wires", () => {
    const entity = newProjectEntity<InserterEntity>(
      { name: "inserter", override_stack_size: 1, pickup_position: { x: 0, y: -1 } },
      pos,
      defines.direction.east,
      2,
    )
    entity.setLastStage(5)
    entity._applyDiffAtStage(3, { override_stack_size: newNilPlaceholder() })
    entity._applyDiffAtStage(5, { name: "fast-inserter" })
    entity.setUnstagedValue(4, { items: [simpleInsertPlan(defines.inventory.chest, "coal", 1)] })
    entity.setExcludedFromBlueprints(2, true)
    const record: DeleteRecord = {
      kind: "delete",
      epoch: 3,
      entity,
      wires: [
        [defines.wire_connector_id.circuit_red, 8 as EntityId, defines.wire_connector_id.circuit_green],
        [defines.wire_connector_id.circuit_green, 9 as EntityId, defines.wire_connector_id.circuit_red],
      ],
      bridges: [
        [8 as EntityId, defines.wire_connector_id.circuit_red, 9 as EntityId, defines.wire_connector_id.circuit_red],
      ],
    }

    const tags = throughUndoStack(encodeDeletionTag(4 as ProjectId, record))
    const result = readDeletionTag(createInserter(), tags)!

    expect(result.project).toBe(4)
    expect(result.record.epoch).toBe(3)
    expect(result.record.wires).toEqual(record.wires)
    expect(result.record.bridges).toEqual(record.bridges)
    expect(result.record.entity).not.toBe(entity)
    expect(result.record.entity).toEqual(entity)
    const { stageDiffs } = result.record.entity as ProjectEntity<InserterEntity>
    expect(stageDiffs?.[3]?.override_stack_size).toEqual(newNilPlaceholder())
  })

  test("the entity gets the direction of the LuaEntity", () => {
    const entity = newProjectEntity({ name: "inserter" }, pos, defines.direction.west, 1)
    const tag = encodeDeletionTag(4 as ProjectId, { kind: "delete", epoch: 1, entity, wires: [] })

    const result = readDeletionTag(createInserter(), throughUndoStack(tag))!
    expect(result.record.entity.direction).toBe(defines.direction.east)
    expect(result.record.wires).toEqual([])
  })

  test("nothing is read without a tag, from another version, or at another position", () => {
    const luaEntity = createInserter()
    expect(readDeletionTag(luaEntity, nil)).toBeNil()
    expect(readDeletionTag(luaEntity, { other: 1 })).toBeNil()
    expect(readDeletionTag(luaEntity, { [DeletionTagName]: { version: 2 } })).toBeNil()

    const entity = newProjectEntity({ name: "inserter" }, Pos(11.5, 10.5), defines.direction.east, 1)
    const tag = encodeDeletionTag(4 as ProjectId, { kind: "delete", epoch: 1, entity, wires: [] })
    expect(readDeletionTag(luaEntity, { [DeletionTagName]: tag as unknown as AnyBasic })).toBeNil()
  })
})
