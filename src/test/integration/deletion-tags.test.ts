// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity } from "factorio:runtime"
import expect from "tstl-expect"
import { EntityId, ProjectEntity } from "../../entity/ProjectEntity"
import { assert, Events } from "../../lib"
import { Pos, Position } from "../../lib/geometry"
import { ProjectId } from "../../project/Project"
import { DeletedEntityTag, DeletionTagName } from "../../project/undo/deletion-tags"
import { clearUndoStacks, pressRedo, pressUndo } from "../undo-util"
import { setupEntityIntegrationTest } from "./integration-test-util"

const pos = Pos(10.5, 10.5)
const pos2 = Pos(12.5, 10.5)

describe("deletion tags", () => {
  const { circuit_red, combinator_output_red } = defines.wire_connector_id
  const ctx = setupEntityIntegrationTest()
  before_each(() => {
    clearUndoStacks(ctx.player)
  })

  function mine(entity: ProjectEntity, stage = entity.firstStage): void {
    ctx.player.mine_entity(ctx.wp.getWorldEntity(entity, stage)!, true)
  }
  function deconstructArea(): void {
    ctx.surfaces[1].deconstruct_area({
      area: [
        [8, 8],
        [14, 14],
      ],
      force: "player",
      player: ctx.player,
    })
  }

  function findEntity(name: string, position: Position = pos): ProjectEntity {
    const entity = ctx.project.content.findCompatibleEntity(name, position, nil, 1)
    assert(entity, `no ${name}`)
    return entity
  }

  /** The deleted entity's id for each action in the item, or false for an action without a tag. */
  function getTaggedIds(stackName: "undo" | "redo", itemIndex = 1): (EntityId | nil | false)[] {
    const stack = ctx.player.undo_redo_stack
    const actions = stackName == "undo" ? stack.get_undo_item(itemIndex) : stack.get_redo_item(itemIndex)
    return actions.map((action) => {
      const tag = action.tags?.[DeletionTagName] as DeletedEntityTag | nil
      return tag ? tag.id : false
    })
  }

  describe("are attached", () => {
    test("at the end of the tick, to a mine", () => {
      const entity = ctx.buildEntity(2)
      mine(entity)
      ctx.assertEntityNotPresent(entity)
      after_ticks(1, () => expect(getTaggedIds("undo")).toEqual([entity.id]))
    })

    test("to a mine, if other items were pushed since", () => {
      const entity = ctx.buildEntity(2)
      mine(entity)
      ctx.buildByHand(2, "iron-chest", pos2)
      after_ticks(1, () => {
        expect(getTaggedIds("undo", 1)).toEqual([false])
        expect(getTaggedIds("undo", 2)).toEqual([entity.id])
      })
    })

    test("at the end of the tick, to each entity of a deconstructed area", () => {
      const entities = [pos, pos2].map((position) => ctx.buildEntity(2, { position }))
      deconstructArea()
      after_ticks(2, () => {
        expect(ctx.project.content.countNumEntities()).toBe(0)
        expect(getTaggedIds("undo").sort()).toEqual(entities.map((entity) => entity.id))
      })
    })

    test("on undo of a build, to the redo item", () => {
      ctx.buildByHand(2, "iron-chest", pos)
      const { id } = findEntity("iron-chest")
      pressUndo(ctx.player)
      expect(ctx.project.content.countNumEntities()).toBe(0)
      expect(getTaggedIds("redo")).toEqual([id])
    })

    test("on redo of a mine, to the undo item", () => {
      mine(ctx.buildEntity(2))
      after_ticks(1, () => {
        pressUndo(ctx.player)
        const { id } = findEntity("inserter")
        pressRedo(ctx.player)
        expect(ctx.project.content.countNumEntities()).toBe(0)
        expect(getTaggedIds("undo")).toEqual([id])
      })
    })

    describe("outside the editor, to an entity the player marked", () => {
      let worldEntity: LuaEntity
      let entity: ProjectEntity
      before_each(() => {
        ctx.player.set_controller({ type: defines.controllers.god })
        entity = ctx.buildEntity(2)
        worldEntity = ctx.wp.getWorldEntity(entity, 2)!
        worldEntity.order_deconstruction("player", ctx.player)
        expect(getTaggedIds("undo")).toEqual([false])
      })
      after_each(() => {
        ctx.player.set_controller({ type: defines.controllers.editor })
      })

      test("when a robot mines it", () => {
        Events.raiseFakeEventNamed("on_robot_mined_entity", { entity: worldEntity, robot: nil!, buffer: nil! })
        worldEntity.destroy()
        after_ticks(1, () => expect(getTaggedIds("undo")).toEqual([entity.id]))
      })
      test("when another mod destroys it", () => {
        worldEntity.destroy({ raise_destroy: true })
        after_ticks(2, () => expect(getTaggedIds("undo")).toEqual([entity.id]))
      })
    })

    test("to each of two crossing rails", () => {
      const { north, east } = defines.direction
      const entities = [north, east].map((direction) =>
        ctx.buildEntity(2, { name: "straight-rail", position: Pos(11, 11), direction }),
      )
      deconstructArea()
      after_ticks(2, () => {
        const actions = ctx.player.undo_redo_stack.get_undo_item(1)
        expect(actions.length).toBe(2)
        for (const action of actions) {
          assume<{ target: { direction?: defines.direction } }>(action)
          const entity = entities.find((e) => e.direction == (action.target.direction ?? north))!
          expect((action.tags?.[DeletionTagName] as DeletedEntityTag).id).toBe(entity.id)
        }
      })
    })

    test("to a turret that faces east, though its undo action has no direction", () => {
      const entity = ctx.buildEntity(2, { name: "gun-turret", position: Pos(11, 11) })
      expect(entity.direction).toBe(defines.direction.east)
      mine(entity)
      after_ticks(1, () => expect(getTaggedIds("undo")).toEqual([entity.id]))
    })

    test("to an entity replaced by another kind of entity", () => {
      const entity = ctx.buildEntity(2, { name: "transport-belt" })
      ctx.buildByHand(2, "underground-belt", pos, defines.direction.east)
      expect(ctx.project.content.hasEntity(entity)).toBe(false)
      after_ticks(1, () => expect(getTaggedIds("undo")).toEqual([entity.id, false]))
    })
  })

  describe("are not attached", () => {
    test("to an upgrade, which deletes nothing", () => {
      ctx.buildEntity(2)
      ctx.buildByHand(2, "fast-inserter", pos, defines.direction.east)
      after_ticks(1, () => expect(getTaggedIds("undo")).toEqual([false, false]))
    })

    test("to a mine at a later stage, which deletes nothing", () => {
      const entity = ctx.buildEntity(2)
      mine(entity, 3)
      after_ticks(1, () => {
        ctx.assertEntityCorrect(entity, false)
        expect(ctx.player.undo_redo_stack.get_undo_item_count()).toBe(0)
      })
    })

    test("to a vehicle", () => {
      const entity = ctx.buildEntity(2, { name: "car" })
      mine(entity)
      expect(ctx.project.content.hasEntity(entity)).toBe(false)
      after_ticks(1, () => expect(getTaggedIds("undo")).toEqual([false]))
    })

    test("if no undo action matches", () => {
      ctx.buildByHand(2, "iron-chest", pos2)
      const entity = ctx.buildEntity(2)
      ctx.wp.getWorldEntity(entity, 2)!.destroy({ raise_destroy: true })
      after_ticks(2, () => {
        ctx.assertEntityNotPresent(entity)
        expect(getTaggedIds("undo")).toEqual([false])
      })
    })
  })

  describe("undoing a deletion", () => {
    function buildPoles(): [ProjectEntity, ProjectEntity] {
      const pole1 = ctx.buildEntity(2, { name: "medium-electric-pole" })
      const pole2 = ctx.buildEntity(2, { name: "medium-electric-pole", position: pos2 })
      ctx.project.content.addWireConnection({
        fromEntity: pole1,
        fromId: circuit_red,
        toEntity: pole2,
        toId: circuit_red,
      })
      return [pole1, pole2]
    }
    function assertPolesWired(pole1: ProjectEntity, pole2: ProjectEntity): void {
      const connections = pole1.wireConnections?.get(pole2)
      assert(connections, "no wires")
      expect(Object.keys(connections).map((connection) => connection.fromId)).toContain(circuit_red)
      ctx.assertEntityCorrect(pole1, false)
      ctx.assertEntityCorrect(pole2, false)
    }

    /** Changes the tag of the only action in the top undo item. */
    function changeTag(changes: Partial<DeletedEntityTag>): void {
      const stack = ctx.player.undo_redo_stack
      const tag = stack.get_undo_tag(1, 1, DeletionTagName) as unknown as DeletedEntityTag
      stack.set_undo_tag(1, 1, DeletionTagName, { ...tag, ...changes })
    }

    test("restores its id, last stage and stage properties", () => {
      const entity = ctx.buildEntity(2)
      ctx.project.content.setEntityLastStage(entity, 4)
      ctx.project.content.setEntityExcludedFromBlueprints(entity, 3, true)
      mine(entity)
      after_ticks(1, () => {
        pressUndo(ctx.player)
        const restored = findEntity("inserter")
        expect(restored).not.toBe(entity)
        expect(restored).toMatchTable({ id: entity.id, firstStage: 2, lastStage: 4 })
        expect(restored.isExcludedFromBlueprints(3)).toBe(true)
        ctx.assertEntityCorrect(restored, false)
      })
    })

    test("restores wires to an entity that was not deleted", () => {
      const [pole1, pole2] = buildPoles()
      mine(pole1)
      after_ticks(1, () => {
        expect(pole2.wireConnections).toBeNil()
        pressUndo(ctx.player)
        assertPolesWired(findEntity("medium-electric-pole"), pole2)
      })
    })

    test("restores wires between entities deleted together", () => {
      const poles = buildPoles()
      deconstructArea()
      after_ticks(2, () => {
        expect(ctx.project.content.countNumEntities()).toBe(0)
        pressUndo(ctx.player)
        const [pole1, pole2] = [pos, pos2].map((position) => findEntity("medium-electric-pole", position))
        expect([pole1.id, pole2.id]).toEqual(poles.map((pole) => pole.id))
        assertPolesWired(pole1, pole2)
      })
    })

    test("restores an entity whose wired neighbour is gone", () => {
      const [pole1, pole2] = buildPoles()
      mine(pole1)
      after_ticks(1, () => {
        ctx.project.actions.forceDeleteEntity(pole2)
        pressUndo(ctx.player)
        const restored = findEntity("medium-electric-pole")
        expect(restored.id).toBe(pole1.id)
        expect(restored.wireConnections).toBeNil()
        ctx.assertEntityCorrect(restored, false)
      })
    })

    test("restores a wire between its own connectors, also if its id is in use", () => {
      const other = ctx.buildEntity(2, { position: pos2 })
      const entity = ctx.buildEntity(2, { name: "selector-combinator" })
      ctx.project.content.addWireConnection({
        fromEntity: entity,
        fromId: circuit_red,
        toEntity: entity,
        toId: combinator_output_red,
      })
      mine(entity)
      after_ticks(1, () => {
        const { wires } = ctx.player.undo_redo_stack.get_undo_tag(1, 1, DeletionTagName) as unknown as DeletedEntityTag
        expect(wires).toEqual([[circuit_red, entity.id, combinator_output_red]])
        changeTag({ id: other.id!, wires: [[circuit_red, other.id!, combinator_output_red]] })
        pressUndo(ctx.player)

        const restored = findEntity("selector-combinator", entity.position)
        expect(restored.id).not.toBe(other.id)
        expect(Object.keys(restored.wireConnections!)).toEqual([restored])
        expect(other.wireConnections).toBeNil()
        for (const stage of $range(2, 6)) {
          const worldEntity = ctx.wp.getWorldEntity(restored, stage)!
          const { connections } = worldEntity.get_wire_connector(circuit_red, true)
          expect(connections.map((connection) => connection.target.owner)).toEqual([worldEntity])
        }
      })
    })

    test("restores an entity replaced by another kind of entity, in every stage", () => {
      const belt = ctx.buildEntity(2, { name: "transport-belt" })
      ctx.buildByHand(2, "underground-belt", pos, defines.direction.east)
      after_ticks(1, () => {
        pressUndo(ctx.player)
        expect(ctx.project.content.countNumEntities()).toBe(1)
        const restored = findEntity("transport-belt")
        expect(restored.id).toBe(belt.id)
        ctx.assertEntityCorrect(restored, false)
      })
    })

    test("outside the editor, restores the entity once its ghost is revived", () => {
      ctx.player.set_controller({ type: defines.controllers.god })
      after_test(() => ctx.player.set_controller({ type: defines.controllers.editor }))
      const entity = ctx.buildEntity(2)
      ctx.project.content.setEntityLastStage(entity, 4)
      mine(entity)
      after_ticks(1, () => {
        pressUndo(ctx.player)
        expect(ctx.project.content.countNumEntities()).toBe(0)
        const ghost = ctx.surfaces[1].find_entities_filtered({ type: "entity-ghost" })[0]
        ghost.revive({ raise_revive: true })

        const restored = findEntity("inserter")
        expect(restored).toMatchTable({ id: entity.id, lastStage: 4 })
        ctx.assertEntityCorrect(restored, false)
      })
    })

    describe("is an ordinary build", () => {
      let entity: ProjectEntity
      before_each(() => {
        entity = ctx.buildEntity(2)
        ctx.project.content.setEntityLastStage(entity, 4)
        mine(entity)
      })
      function undoAndAssertOrdinary(): void {
        pressUndo(ctx.player)
        expect(ctx.project.content.countNumEntities()).toBe(1)
        const built = findEntity("inserter")
        expect(built.id).not.toBe(entity.id)
        expect(built.firstStage).toBe(2)
        expect(built.lastStage).toBeNil()
        ctx.assertEntityCorrect(built, false)
      }

      test("if the tag is from another version", () => {
        after_ticks(1, () => {
          changeTag({ version: 2 as never })
          undoAndAssertOrdinary()
        })
      })
      test("if the tag is for another project", () => {
        after_ticks(1, () => {
          changeTag({ project: (ctx.project.id + 1) as ProjectId })
          undoAndAssertOrdinary()
        })
      })
      test("if the tag has an old epoch", () => {
        after_ticks(1, () => {
          changeTag({ epoch: 0 })
          undoAndAssertOrdinary()
        })
      })
      test("if stages were inserted since", () => {
        after_ticks(1, () => {
          ctx.project.insertStage(6)
          undoAndAssertOrdinary()
        })
      })
      test("if the stage is not the entity's first", () => {
        after_ticks(1, () => {
          const tag = ctx.player.undo_redo_stack.get_undo_tag(1, 1, DeletionTagName) as unknown as DeletedEntityTag
          changeTag({ info: { ...tag.info, firstStage: 1 } })
          undoAndAssertOrdinary()
        })
      })
      test("if the position was taken in a later stage", () => {
        after_ticks(1, () => {
          const existing = ctx.buildEntity(3)
          undoAndAssertOrdinary()
          expect(findEntity("inserter")).toBe(existing)
        })
      })
    })
  })

  describe("staged data and id survive", () => {
    function addStagedData(entity: ProjectEntity): void {
      ctx.project.content.setEntityLastStage(entity, 5)
      ctx.project.content.setEntityExcludedFromBlueprints(entity, 3, true)
    }
    function assertRestored(original: ProjectEntity): void {
      expect(ctx.project.content.countNumEntities()).toBe(1)
      const restored = findEntity(original.firstValue.name)
      expect(restored).toMatchTable({ id: original.id, firstStage: 2, lastStage: 5 })
      expect(restored.isExcludedFromBlueprints(3)).toBe(true)
      ctx.assertEntityCorrect(restored, false)
    }

    test("mine, undo, redo, undo", () => {
      const entity = ctx.buildEntity(2)
      addStagedData(entity)
      mine(entity)
      after_ticks(1, () => {
        pressUndo(ctx.player)
        assertRestored(entity)
        pressRedo(ctx.player)
        expect(ctx.project.content.countNumEntities()).toBe(0)
        pressUndo(ctx.player)
        assertRestored(entity)
      })
    })

    test("build, undo, redo, undo, redo", () => {
      ctx.buildByHand(2, "inserter", pos, defines.direction.east)
      const entity = findEntity("inserter")
      addStagedData(entity)
      function undoAndRedo(): void {
        pressUndo(ctx.player)
        expect(ctx.project.content.countNumEntities()).toBe(0)
        pressRedo(ctx.player)
        assertRestored(entity)
      }
      undoAndRedo()
      undoAndRedo()
    })
  })
})
