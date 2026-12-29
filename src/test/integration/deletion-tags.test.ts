// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity } from "factorio:runtime"
import expect from "tstl-expect"
import { EntityId, ProjectEntity } from "../../entity/ProjectEntity"
import { Events } from "../../lib"
import { Pos } from "../../lib/geometry"
import { DeletedEntityTag, DeletionTagName } from "../../project/undo/deletion-tags"
import { clearUndoStacks, pressRedo, pressUndo } from "../undo-util"
import { setupEntityIntegrationTest } from "./integration-test-util"

const pos = Pos(10.5, 10.5)
const pos2 = Pos(12.5, 10.5)

describe("deletion tags", () => {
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
      const { id } = ctx.project.content.findCompatibleEntity("iron-chest", pos, nil, 2)!
      pressUndo(ctx.player)
      expect(ctx.project.content.countNumEntities()).toBe(0)
      expect(getTaggedIds("redo")).toEqual([id])
    })

    test("on redo of a mine, to the undo item", () => {
      mine(ctx.buildEntity(2))
      after_ticks(1, () => {
        pressUndo(ctx.player)
        const { id } = ctx.project.content.findCompatibleEntity("inserter", pos, nil, 2)!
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
})
