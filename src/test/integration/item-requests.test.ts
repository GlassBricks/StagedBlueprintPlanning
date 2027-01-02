// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BlueprintEntity, BlueprintInsertPlan } from "factorio:runtime"
import expect from "tstl-expect"
import { updateEntity } from "../../entity/save-load"
import { assert } from "../../lib"
import { Pos } from "../../lib/geometry"
import { ProjectEntity } from "../../project/content/ProjectEntity"
import { luaEntityPossiblyUpdated } from "../../project/event-handlers"
import { getProjectServices } from "../../project/project-services"
import { rebuildStage } from "../../project/stage-operations"
import { simpleInsertPlan } from "../entity/entity-util"
import { setupEntityIntegrationTest } from "./integration-test-util"

const ctx = setupEntityIntegrationTest()

describe("item requests", () => {
  const pos = Pos(0.5, 0.5)
  const slot = 2
  const count = 2
  const chestPlateInsertPlan = simpleInsertPlan(defines.inventory.chest, "iron-plate", slot, count)
  function buildChest(): ProjectEntity {
    return ctx.buildEntity(1, { name: "iron-chest", position: pos })
  }
  function buildFurnaceWithFuelRequest(): [ProjectEntity, BlueprintInsertPlan] {
    const projectEntity = ctx.buildEntity(1, { name: "steel-furnace", position: pos })
    const worldEntity = ctx.wp.getWorldEntity(projectEntity, 1)!
    const insertPlan: BlueprintInsertPlan = {
      id: { name: "coal" },
      items: {
        in_inventory: [
          {
            inventory: defines.inventory.fuel,
            stack: 0,
            count: 2,
          },
        ],
      },
    }
    worldEntity.surface.create_entity({
      name: "item-request-proxy",
      target: worldEntity,
      force: worldEntity.force,
      position: projectEntity.position,
      modules: [insertPlan],
    })

    return [projectEntity, insertPlan]
  }
  function paste(entity: BlueprintEntity, build_mode?: defines.build_mode): void {
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities([entity])
    ctx.player.teleport([0, 0], ctx.surfaces[0])
    ctx.player.build_from_cursor({ position: pos, build_mode })
  }

  test("saves an entity with item requests", () => {
    const projectChest = buildChest()
    const chest = ctx.wp.getWorldEntity(projectChest, 2)!
    updateEntity(
      chest,
      { name: "iron-chest" },
      {
        items: [chestPlateInsertPlan],
      },
      0,
    )
    assert(chest.item_request_proxy)

    luaEntityPossiblyUpdated(chest, nil)

    expect(projectChest.getPropertyAllStages("unstagedValue")).toEqual({ 2: { items: [chestPlateInsertPlan] } })
    expect(chest.item_request_proxy?.insert_plan).toEqual([chestPlateInsertPlan])

    ctx.assertEntityCorrect(projectChest, false)
  })

  test("pasting restores the blueprint unchanged after recovering item requests via tags", () => {
    paste({ entity_number: 1, name: "iron-chest", position: pos, items: [chestPlateInsertPlan] })

    after_ticks(2, () => {
      const entity = ctx.player.cursor_stack!.get_blueprint_entities()![0]
      expect(entity.tags).toBeNil()
      expect(entity.items).toEqual([chestPlateInsertPlan])
    })
  })

  describe("pasting a blueprint with item requests", () => {
    test("chest with item request is saved as unstaged value", () => {
      paste({ entity_number: 1, name: "iron-chest", position: pos, items: [chestPlateInsertPlan] })

      const chest = ctx.surfaces[0].find_entity("iron-chest", pos)!
      expect(chest).toBeAny()
      expect(chest.item_request_proxy?.insert_plan).toEqual([chestPlateInsertPlan])

      const projectChest = ctx.project.content.findCompatibleWithLuaEntity(chest, nil, 1)!
      expect(projectChest).toBeAny()
      expect(projectChest.getUnstagedValue(1)).toEqual({ items: [chestPlateInsertPlan] })

      ctx.assertEntityCorrect(projectChest, false)
    })

    test("assembling-machine-2 with prod module item requests is saved as value", () => {
      const moduleInsertPlan: BlueprintInsertPlan = simpleInsertPlan(
        defines.inventory.crafter_modules,
        "productivity-module",
        0,
      )
      paste({
        entity_number: 1,
        name: "assembling-machine-2",
        position: pos,
        recipe: "iron-gear-wheel",
        items: [moduleInsertPlan],
      })

      const assembler = ctx.surfaces[0].find_entity("assembling-machine-2", pos)!
      expect(assembler).toBeAny()
      expect(assembler.item_request_proxy?.insert_plan).toBeNil()

      const projectAssembler = ctx.project.content.findCompatibleWithLuaEntity(assembler, nil, 1)!
      expect(projectAssembler).toBeAny()
      expect(projectAssembler.getUnstagedValue(1)).toBeNil()
      expect(projectAssembler.getValueAtStage(1)!.items).toEqual([moduleInsertPlan])

      ctx.assertEntityCorrect(projectAssembler, false)
    })
    test("identical item requests onto a furnace", () => {
      const [projectEntity, insertPlan] = buildFurnaceWithFuelRequest()

      const worldEntity = ctx.wp.getWorldEntity(projectEntity, 1)!
      worldEntity.item_request_proxy?.destroy()

      paste({ entity_number: 1, name: "steel-furnace", position: pos, items: [insertPlan] }, defines.build_mode.forced)

      luaEntityPossiblyUpdated(worldEntity, nil)

      expect(projectEntity.getUnstagedValue(1)).toEqual({
        items: [insertPlan],
      })
      expect(worldEntity.item_request_proxy?.insert_plan).toEqual([insertPlan])

      ctx.assertEntityCorrect(projectEntity, false)
    })
  })

  test("rebuilding an entity with item requests", () => {
    const projectChest = buildChest()
    getProjectServices(ctx.project).mutator.setEntityUnstagedValue(projectChest, 2, { items: [chestPlateInsertPlan] })

    const chest = ctx.wp.getWorldEntity(projectChest, 2)!
    expect(chest.item_request_proxy?.insert_plan).toEqual([chestPlateInsertPlan])

    rebuildStage(ctx.project.getStage(2)!)

    const newChest = ctx.wp.getWorldEntity(projectChest, 2)!
    expect(newChest.item_request_proxy?.insert_plan).toEqual([chestPlateInsertPlan])
    expect(projectChest.getUnstagedValue(2)).toEqual({ items: [chestPlateInsertPlan] })

    ctx.assertEntityCorrect(projectChest, false)
  })

  test("saves a furnace with fuel requests", () => {
    const [projectEntity, insertPlan] = buildFurnaceWithFuelRequest()
    const worldEntity = ctx.wp.getWorldEntity(projectEntity, 1)!

    luaEntityPossiblyUpdated(worldEntity, nil)
    expect(projectEntity.getUnstagedValue(1)).toEqual({
      items: [insertPlan],
    })
    expect(projectEntity.firstValue.items).toBeNil()

    ctx.assertEntityCorrect(projectEntity, false)

    worldEntity.item_request_proxy!.destroy()
    luaEntityPossiblyUpdated(worldEntity, nil)

    expect(projectEntity.getUnstagedValue(1)).toBeNil()
    expect(projectEntity.firstValue.items).toBeNil()

    ctx.assertEntityCorrect(projectEntity, false)
  })
})
