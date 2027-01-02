// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BlueprintEntity } from "factorio:runtime"
import expect from "tstl-expect"
import { AssemblingMachineEntity } from "../../entity/Entity"
import { StageInfoExport } from "../../import-export/entity"
import { assert, Events } from "../../lib"
import { BBox, Pos } from "../../lib/geometry"
import { ProjectEntity } from "../../project/content/ProjectEntity"
import { endPaste, startPaste } from "../../project/event-handlers/blueprint-paste"
import { getProjectServices } from "../../project/project-services"
import { newNilPlaceholder } from "../../utils/diff-value"
import { countWorldUpdates, setupEntityIntegrationTest } from "./integration-test-util"
import direction = defines.direction

const ctx = setupEntityIntegrationTest()
const pos = Pos(10.5, 10.5)

describe("blueprinting", () => {
  test.each<{ label: string; buildMode: defines.build_mode; expected: string }>([
    {
      label: "super-forced paste upgrades entity",
      buildMode: defines.build_mode.superforced,
      expected: "fast-inserter",
    },
    { label: "forced paste does not upgrade entity", buildMode: defines.build_mode.forced, expected: "inserter" },
  ])("$label", ({ buildMode, expected }) => {
    const bpEntity: BlueprintEntity = {
      entity_number: 1,
      name: "fast-inserter",
      position: Pos(0.5, 0.5),
      direction: direction.west,
    }
    const entity = ctx.buildEntity(1, { name: "inserter", position: pos, direction: direction.west })
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities([
      bpEntity,
      {
        entity_number: 2,
        name: "transport-belt",
        position: Pos(0, 2),
        direction: direction.south,
      },
    ])
    stack.blueprint_snap_to_grid = [1, 1]
    stack.blueprint_absolute_snapping = true

    ctx.player.teleport([0, 0], ctx.surfaces[0])
    ctx.player.build_from_cursor({
      position: pos,
      build_mode: buildMode,
    })

    expect(entity.firstValue).toMatchTable({ name: expected })
    expect(ctx.wp.getWorldEntity(entity, 1)).toMatchTable({ name: expected })
  })

  test("upgrades entity to different quality with super-force build", () => {
    const entity = ctx.buildEntity(1, {
      name: "iron-chest",
      position: pos,
      direction: direction.east,
    })
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities([
      {
        entity_number: 1,
        name: "iron-chest",
        quality: "legendary",
        position: Pos(0.5, 0.5),
        direction: direction.east,
      },
    ])
    stack.blueprint_snap_to_grid = [1, 1]
    stack.blueprint_absolute_snapping = true

    ctx.player.teleport([0, 0], ctx.surfaces[0])
    ctx.player.build_from_cursor({
      position: pos,
      build_mode: defines.build_mode.superforced,
    })

    expect(entity.firstValue).toMatchTable({ name: "iron-chest", quality: "legendary" })
    expect(ctx.wp.getWorldEntity(entity, 1)).toMatchTable({
      name: "iron-chest",
      quality: { name: "legendary" },
    })
  })

  test("upgrades entity to different quality in higher stage with super-force build", () => {
    const entity = ctx.buildEntity(1, {
      name: "iron-chest",
      position: pos,
      direction: direction.east,
    })
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities([
      {
        entity_number: 1,
        name: "iron-chest",
        quality: "legendary",
        position: Pos(0.5, 0.5),
        direction: direction.east,
      },
    ])
    stack.blueprint_snap_to_grid = [1, 1]
    stack.blueprint_absolute_snapping = true

    ctx.player.teleport([0, 0], ctx.surfaces[1])
    ctx.player.build_from_cursor({
      position: pos,
      build_mode: defines.build_mode.superforced,
    })

    expect(entity.firstValue).toEqual({ name: "iron-chest" })
    expect(entity.stageDiffs).toEqual({
      2: { name: "iron-chest", quality: "legendary" },
    })
    expect(entity.getValueAtStage(2)).toEqual({ name: "iron-chest", quality: "legendary" })
    expect(ctx.wp.getWorldEntity(entity, 2)).toMatchTable({
      name: "iron-chest",
      quality: { name: "legendary" },
    })
  })

  test("upgrades entity with wires via blueprint", () => {
    const entity1: BlueprintEntity = {
      entity_number: 1,
      name: "fast-inserter",
      position: Pos(0.5, 0.5),
      direction: direction.west,
      wires: [[1, defines.wire_connector_id.circuit_red, 2, defines.wire_connector_id.circuit_red]],
    }
    const entity2: BlueprintEntity = {
      entity_number: 2,
      name: "transport-belt",
      position: Pos(0, 2),
      direction: direction.south,
      wires: [[2, defines.wire_connector_id.circuit_red, 1, defines.wire_connector_id.circuit_red]],
    }
    const entity = ctx.buildEntity(1, { name: "inserter", position: pos, direction: direction.west })
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities([entity1, entity2])
    stack.blueprint_snap_to_grid = [1, 1]
    stack.blueprint_absolute_snapping = true

    ctx.player.teleport([0, 0], ctx.surfaces[0])
    ctx.player.build_from_cursor({ position: pos, build_mode: defines.build_mode.superforced })

    const expected = "fast-inserter"
    expect(entity.firstValue).toMatchTable({ name: expected })
    expect(ctx.wp.getWorldEntity(entity, 1)).toMatchTable({ name: expected })
    expect(entity.wireConnections).toBeAny()
  })

  describe.each(["editor", "god"] as const)("pasting upgraded, wired entities, as %s", (controller) => {
    const red = defines.wire_connector_id.circuit_red
    const pos2 = pos.plus(Pos(2, 0))
    before_each(() => {
      if (controller == "editor") return
      ctx.player.set_controller({ type: defines.controllers.god })
      after_test(() => ctx.player.set_controller({ type: defines.controllers.editor }))
    })

    function paste(stage: number, names: string[], stageInfo?: StageInfoExport): void {
      const stack = ctx.player.cursor_stack!
      stack.set_stack("blueprint")
      stack.set_blueprint_entities(
        names.map((name, i): BlueprintEntity => ({
          entity_number: i + 1,
          name,
          position: Pos(0.5 + 2 * i, 0.5),
          direction: direction.east,
          wires: [[1, red, 2, red]],
          tags: stageInfo && { bp100: stageInfo },
        })),
      )
      stack.blueprint_snap_to_grid = [1, 1]
      stack.blueprint_absolute_snapping = true
      ctx.player.teleport([0, 0], ctx.surfaces[stage - 1])
      ctx.player.build_from_cursor({ position: pos, build_mode: defines.build_mode.superforced })
      stack.clear()
    }

    /** Not `assertEntityCorrect`, as wiring an entity adds default circuit settings in the world. */
    function assertWiredInAllStages([entity, other]: ProjectEntity[]): void {
      expect(entity.wireConnections?.get(other)).toBeAny()
      for (const stage of $range(entity.firstStage, entity.lastStage ?? 6)) {
        const worldEntity = ctx.wp.getWorldEntity(entity, stage)!
        expect(worldEntity.name).toBe(entity.getValueAtStage(stage)!.name)
        const connections = worldEntity.get_wire_connector(red, true).connections
        expect(connections.map((connection) => connection.target.owner)).toEqual([ctx.wp.getWorldEntity(other, stage)])
      }
    }

    test.each<[stage: number, names: [string, string]]>([
      [1, ["fast-inserter", "fast-inserter"]],
      [2, ["fast-inserter", "fast-inserter"]],
      [2, ["fast-inserter", "inserter"]],
      [2, ["inserter", "fast-inserter"]],
    ])("in stage %s, %s", (stage, names) => {
      const entities = [pos, pos2].map((position) => ctx.buildEntity(1, { position }))
      paste(stage, names)
      assertWiredInAllStages(entities)
      for (const [i, entity] of ipairs(entities)) {
        expect(entity.getValueAtStage(stage)!.name).toBe(names[i - 1])
        if (stage == 2) expect(entity.firstValue.name).toBe("inserter")
      }
    })

    test("with stage info that has no first value", () => {
      const entities = [pos, pos2].map((position) => ctx.buildEntity(1, { name: "iron-chest", position }))
      paste(2, ["steel-chest", "steel-chest"], { firstStage: 2, lastStage: 4 })
      assertWiredInAllStages(entities)
      for (const entity of entities) {
        expect(entity).toMatchTable({ firstStage: 2, lastStage: 4, firstValue: { name: "steel-chest" } })
        expect(entity.hasStageDiff()).toBe(false)
      }
    })

    test("with stage info, downgrading to normal quality", () => {
      const entities = [pos, pos2].map((position) =>
        ctx.buildEntity(1, { name: "iron-chest", quality: "legendary", position }),
      )
      for (const entity of entities) expect(entity.firstValue.quality).toBe("legendary")
      paste(1, ["iron-chest", "iron-chest"], { firstStage: 1, lastStage: nil })
      assertWiredInAllStages(entities)
      for (const entity of entities) {
        expect(entity.firstValue.quality).toBeNil()
        expect(ctx.wp.getWorldEntity(entity, 1)!.quality.name).toBe("normal")
      }
    })

    test("with stage info where a later stage has the upgrade", () => {
      const entities = [pos, pos2].map((position) => ctx.buildEntity(2, { name: "iron-chest", position }))
      paste(3, ["steel-chest", "steel-chest"], {
        firstStage: 1,
        lastStage: nil,
        firstValue: { name: "iron-chest" },
        stageDiffs: { 3: { name: "steel-chest" } },
      })
      assertWiredInAllStages(entities)
      for (const entity of entities) {
        expect(entity).toMatchTable({ firstStage: 1, firstValue: { name: "iron-chest" } })
        expect(entity.stageDiffs).toEqual({ 3: { name: "steel-chest", quality: newNilPlaceholder() } })
      }
    })
  })

  test("upgrades held until the paste ends update the world once, also for an underground belt pair", () => {
    ctx.player.set_controller({ type: defines.controllers.god })
    after_test(() => ctx.player.set_controller({ type: defines.controllers.editor }))
    const underground = { name: "underground-belt", direction: direction.east } as const
    const upgrades = new LuaMap<ProjectEntity, string>()
    upgrades.set(ctx.buildEntity(1, { ...underground, type: "input", position: pos }), "fast-underground-belt")
    upgrades.set(
      ctx.buildEntity(1, { ...underground, type: "output", position: pos.plus(Pos(3, 0)) }),
      "fast-underground-belt",
    )
    upgrades.set(ctx.buildEntity(1, { name: "inserter", position: pos.plus(Pos(0, 2)) }), "fast-inserter")

    startPaste(ctx.project.getStage(2)!)
    for (const [entity, target] of upgrades) {
      ctx.wp.getWorldEntity(entity, 2)!.order_upgrade({ force: "player", target, player: ctx.player })
      expect(entity.getUpgradeAtStage(2).name).not.toBe(target)
    }
    expect(countWorldUpdates(endPaste)).toBe(1)

    for (const [entity, target] of upgrades) {
      expect(entity.getUpgradeAtStage(1).name).not.toBe(target)
      expect(entity.getUpgradeAtStage(2).name).toBe(target)
      expect(ctx.wp.getWorldEntity(entity, 2)!.to_be_upgraded()).toBe(false)
      ctx.assertEntityCorrect(entity, false)
    }
  })

  describe.each([defines.direction.north, defines.direction.northeast])("with rail direction %d", (diag) => {
    test.each([defines.direction.east, defines.direction.south])(
      "pastes a straight rail in blueprint direction %s",
      (direction) => {
        const entity: BlueprintEntity = {
          entity_number: 1,
          name: "straight-rail",
          position: Pos(1, 1),
          direction: diag,
        }
        const stack = ctx.player.cursor_stack!
        stack.set_stack("blueprint")
        stack.set_blueprint_entities([entity])
        stack.blueprint_snap_to_grid = [2, 2]
        stack.blueprint_absolute_snapping = true

        const pos = Pos(5, 5)
        ctx.player.teleport([0, 0], ctx.surfaces[0])
        ctx.player.build_from_cursor({ position: pos, direction, build_mode: defines.build_mode.normal })

        const rail = ctx.surfaces[0].find_entities_filtered({
          name: "straight-rail",
          area: BBox.around(pos, 4),
          limit: 1,
        })[0]
        expect(rail).toBeAny()
        const expected = (diag + direction) % 8
        expect(rail.direction).toEqual(expected)

        const projectEntity = ctx.project.content.findCompatibleWithLuaEntity(rail, nil, 1)

        expect(projectEntity).toBeAny()
        expect(ctx.wp.getWorldEntity(projectEntity!, 1)).toEqual(rail)

        expect(projectEntity!.direction).toEqual(expected)
      },
    )
  })

  test("pasting diagonal rail at same position but different direction", () => {
    const entity: BlueprintEntity = {
      entity_number: 1,
      name: "straight-rail",
      position: Pos(1, 1),
      direction: defines.direction.northeast,
    }
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities([entity])

    const pos = Pos(4, 4)
    ctx.player.teleport([0, 0], ctx.surfaces[0])

    ctx.player.build_from_cursor({
      position: pos,
      direction: defines.direction.north,
      build_mode: defines.build_mode.forced,
    })
    const rail = ctx.surfaces[0].find_entities_filtered({
      name: "straight-rail",
      position: pos,
      radius: 0,
      direction: defines.direction.northeast,
    })[0]
    expect(rail).toBeAny()

    ctx.player.build_from_cursor({
      position: pos,
      direction: defines.direction.east,
      build_mode: defines.build_mode.forced,
    })
    const rail2 = ctx.surfaces[0].find_entities_filtered({
      name: "straight-rail",
      position: pos,
      radius: 0,
      direction: defines.direction.southeast,
    })[0]
    expect(rail2).toBeAny()

    const entity1 = ctx.project.content.findCompatibleWithLuaEntity(rail, nil, 1)
    const entity2 = ctx.project.content.findCompatibleWithLuaEntity(rail2, nil, 1)
    expect(entity1).toBeAny()
    expect(entity2).toBeAny()

    expect(entity1!.direction).toEqual(defines.direction.northeast)
    expect(entity2!.direction).toEqual(defines.direction.southeast)

    expect(ctx.wp.getWorldEntity(entity1!, 1)).toEqual(rail)
    expect(ctx.wp.getWorldEntity(entity2!, 1)).toEqual(rail2)
  })

  describe.each([
    "straight-rail",
    "half-diagonal-rail",
    "curved-rail-a",
    "curved-rail-b",
    "storage-tank",
    "assembling-machine-2",
    "small-electric-pole",
    "boiler",
    "underground-belt",
  ])("pasting %s", (entityName) => {
    test.each<[string, defines.direction, defines.direction, defines.build_mode]>([
      ["not rotated", defines.direction.north, defines.direction.north, defines.build_mode.forced],
      ["entity rotated", defines.direction.east, defines.direction.north, defines.build_mode.forced],
      ["pasted rotated", defines.direction.north, defines.direction.east, defines.build_mode.forced],
      ["entity and paste rotated", defines.direction.east, defines.direction.east, defines.build_mode.forced],
      ["superforced mode", defines.direction.east, defines.direction.east, defines.build_mode.superforced],
    ])("%s", (_, entityDirection, pasteDirection, buildMode) => {
      const bboxSize = BBox.size(prototypes.entity[entityName].collision_box)
      const pos = Pos(bboxSize.x % 2 == 0 ? 0 : 0.5, bboxSize.y % 2 == 0 ? 0 : 0.5)
      const entity: BlueprintEntity = {
        entity_number: 1,
        name: entityName,
        position: pos,
        direction: entityDirection,
      }
      const stack = ctx.player.cursor_stack!
      stack.set_stack("blueprint")
      stack.set_blueprint_entities([entity])
      ctx.player.teleport([0, 0], ctx.surfaces[0])
      ctx.player.build_from_cursor({
        position: Pos(0, 0),
        direction: pasteDirection,
        build_mode: buildMode,
      })
      const luaEntity = ctx.surfaces[0].find_entities_filtered({
        name: entityName,
        position: pos,
        radius: 2,
        limit: 1,
      })[0]
      expect(luaEntity).toBeAny()
      const projEntity = ctx.project.content.findCompatibleWithLuaEntity(luaEntity, nil, 1)!
      expect(projEntity).toBeAny()
      expect(projEntity.position).toEqual(luaEntity.position)
      expect(projEntity.direction).toEqual(luaEntity.direction)
      expect(ctx.wp.getWorldEntity(projEntity, 1)).toEqual(luaEntity)

      ctx.assertEntityCorrect(projEntity, false)
    })
  })

  test("pasting two overlapping curved-rail-a matches both by position", () => {
    const entities: BlueprintEntity[] = [
      {
        entity_number: 1,
        name: "curved-rail-a",
        position: Pos(0, 0),
        direction: defines.direction.northwest,
      },
      {
        entity_number: 2,
        name: "curved-rail-a",
        position: Pos(2, 0),
        direction: defines.direction.northwest,
      },
    ]
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities(entities)

    ctx.player.teleport([0, 0], ctx.surfaces[0])
    ctx.player.build_from_cursor({
      position: Pos(0, 0),
      direction: defines.direction.north,
      build_mode: defines.build_mode.forced,
    })

    const rails = ctx.surfaces[0].find_entities_filtered({
      name: "curved-rail-a",
      area: BBox.around(Pos(0, 0), 10),
    })
    expect(rails).toHaveLength(2)

    const [rail1, rail2] = rails
    const projEntity1 = ctx.project.content.findCompatibleWithLuaEntity(rail1, nil, 1)
    const projEntity2 = ctx.project.content.findCompatibleWithLuaEntity(rail2, nil, 1)
    expect(projEntity1).toBeAny()
    expect(projEntity2).toBeAny()
    expect(projEntity1).not.toEqual(projEntity2)

    expect(ctx.wp.getWorldEntity(projEntity1!, 1)).toEqual(rail1)
    expect(ctx.wp.getWorldEntity(projEntity2!, 1)).toEqual(rail2)
  })

  test("pasting a rotated blueprint with a rotated fluid tank", () => {
    const entity: BlueprintEntity = {
      entity_number: 1,
      name: "storage-tank",
      position: Pos(0, 0),
      direction: 4,
    }
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities([entity])

    const pos = Pos(5, 5)

    ctx.player.teleport([0, 0], ctx.surfaces[0])
    ctx.player.build_from_cursor({ position: pos, direction: 4, build_mode: defines.build_mode.forced })
    const tank = ctx.surfaces[0].find_entity("storage-tank", pos)!
    expect(tank).toBeAny()

    expect(tank.direction).toBe(0)

    const entity1 = ctx.project.content.findCompatibleWithLuaEntity(tank, nil, 1)!
    expect(entity1).toBeAny()
    expect(entity1.direction).toBe(0)
    expect(ctx.wp.getWorldEntity(entity1, 1)).toEqual(tank)

    ctx.assertEntityCorrect(entity1, false)
  })

  test("pasting a power pole at a lower stage moves it", () => {
    const pole = ctx.buildEntity(3, { name: "medium-electric-pole", position: Pos(0.5, 0.5) })

    const entity: BlueprintEntity = {
      entity_number: 1,
      name: "medium-electric-pole",
      position: Pos(0.5, 0.5),
    }

    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities([entity])

    ctx.player.teleport([0, 0], ctx.surfaces[2 - 1])
    ctx.player.build_from_cursor({ position: Pos(0.5, 0.5), direction: 0, build_mode: defines.build_mode.forced })

    const pole2 = ctx.surfaces[2 - 1].find_entity("medium-electric-pole", Pos(0.5, 0.5))!
    expect(pole2).toBeAny()

    expect(pole.firstStage).toBe(2)
    expect(ctx.wp.getWorldEntity(pole, 2)).toEqual(pole2)

    ctx.assertEntityCorrect(pole, false)
  })
})

describe("pasting staged data that needs to be normalized", () => {
  const stageInfo: StageInfoExport<AssemblingMachineEntity> = {
    firstStage: 2,
    lastStage: 5,
    firstValue: { name: "assembling-machine-1", recipe: "iron-gear-wheel", recipe_quality: "normal" },
    stageDiffs: {
      2: { recipe: "copper-cable" },
      3: { recipe: "copper-cable" },
      4: { recipe: "iron-stick" },
      6: { recipe: "pipe" },
    },
    stageProperties: { excludedFromBlueprints: { 1: true, 3: true, 6: true } },
  }

  function pasteAtStage2(): void {
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities([
      { entity_number: 1, name: "assembling-machine-1", position: Pos(0.5, 0.5), tags: { bp100: stageInfo } },
    ])
    ctx.player.teleport(pos, ctx.surfaces[1])
    ctx.player.build_from_cursor({ position: pos })
  }

  function assertPastedAndNormalized(): void {
    const [entity] = ctx.project.content.allEntities() as ProjectEntity<AssemblingMachineEntity>[]
    expect(entity.lastStage).toBe(5)
    expect([2, 3, 4, 5].map((stage) => entity.getValueAtStage(stage)!.recipe)).toEqual([
      "copper-cable",
      "copper-cable",
      "iron-stick",
      "iron-stick",
    ])
    expect(entity.stageDiffs).toEqual({ 4: { recipe: "iron-stick", recipe_quality: "normal" } })
    expect(entity.getPropertyAllStages("excludedFromBlueprints")).toEqual({ 3: true })
    ctx.assertEntityCorrect(entity, false)
    for (const stage of $range(1, 6)) {
      const hasHighlight = ctx.wp.entityStorage.get(entity, "configChangedHighlight", stage) != nil
      expect(hasHighlight)
        .comment(`stage ${stage}`)
        .toBe(stage == 4)
    }
  }

  test("as a new entity", () => {
    pasteAtStage2()
    assertPastedAndNormalized()
  })

  test("over an existing entity in another stage", () => {
    const entity = ctx.buildEntity(1, { name: "assembling-machine-1", position: pos, recipe: "pipe" })
    pasteAtStage2()
    expect(entity.firstStage).toBe(2)
    assertPastedAndNormalized()
  })
})

test("a paste whose stage move is refused is reverted in the world", () => {
  const name = "assembling-machine-1"
  const below = ctx.buildEntity(1, { name, position: pos, recipe: "pipe" })
  getProjectServices(ctx.project).mutator.setEntityLastStage(below, 2)
  const entity = ctx.buildEntity(3, { name, position: pos, recipe: "iron-stick" })

  const recipe = "copper-cable"
  const stageInfo: StageInfoExport<AssemblingMachineEntity> = {
    firstStage: 2,
    lastStage: nil,
    firstValue: { name, recipe },
  }
  const stack = ctx.player.cursor_stack!
  stack.set_stack("blueprint")
  stack.set_blueprint_entities([
    { entity_number: 1, name, recipe, position: Pos(0.5, 0.5), tags: { bp100: stageInfo } },
  ])
  ctx.player.teleport(pos, ctx.surfaces[3])
  ctx.player.build_from_cursor({ position: pos })

  expect(entity.firstStage).toBe(3)
  expect([1, 2].map((stage) => ctx.wp.getWorldEntity(below, stage)!.get_recipe()[0]!.name)).toEqual(["pipe", "pipe"])
  expect([3, 4, 5].map((stage) => ctx.wp.getWorldEntity(entity, stage)!.get_recipe()[0]!.name)).toEqual([
    "iron-stick",
    "iron-stick",
    "iron-stick",
  ])
})

describe("pasting staged data in a stage before its first stage keeps the first stage", () => {
  function pasteAtStage(stage: number, firstStage: number): void {
    const stageInfo: StageInfoExport = { firstStage, lastStage: nil, firstValue: { name: "iron-chest" } }
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities([
      { entity_number: 1, name: "iron-chest", position: Pos(0.5, 0.5), tags: { bp100: stageInfo } },
    ])
    ctx.player.teleport(pos, ctx.surfaces[stage - 1])
    ctx.player.build_from_cursor({ position: pos })
  }

  function assertOnlyEntityStartsAt(firstStage: number): void {
    const entities = ctx.project.content.allEntities()
    expect(entities).toHaveLength(1)
    expect(entities[0].firstStage).toBe(firstStage)
    ctx.assertEntityCorrect(entities[0], false)
  }

  test("as a new entity", () => {
    pasteAtStage(1, 3)
    assertOnlyEntityStartsAt(3)
  })

  test.each([1, 3, 4])("over an existing entity in stage %d", (existingStage) => {
    ctx.buildEntity(existingStage, { name: "iron-chest", position: pos })
    pasteAtStage(1, 3)
    assertOnlyEntityStartsAt(3)
  })
})

test("pasting staged data in a stage after its last stage adds only that entity", () => {
  const stageInfo: StageInfoExport = { firstStage: 1, lastStage: 2, firstValue: { name: "iron-chest" } }
  const stack = ctx.player.cursor_stack!
  stack.set_stack("blueprint")
  stack.set_blueprint_entities([
    { entity_number: 1, name: "iron-chest", position: Pos(0.5, 0.5), tags: { bp100: stageInfo } },
  ])
  ctx.player.teleport(pos, ctx.surfaces[3])
  ctx.player.build_from_cursor({ position: pos })

  expect(ctx.project.content.countNumEntities()).toBe(1)
  const entity = ctx.project.content.findCompatibleEntity("iron-chest", pos, nil, 1)!
  expect(entity.lastStage).toBe(2)
  ctx.assertEntityCorrect(entity, false)
  expect(ctx.surfaces[3].count_entities_filtered({ position: pos })).toBe(0)
})

test("mirroring an entity", () => {
  const chemPlant = ctx.buildEntity(1, {
    name: "chemical-plant",
    recipe: "light-oil-cracking",
  })
  const luaEntity = ctx.wp.getWorldEntity(chemPlant, 1)
  assert(luaEntity)
  luaEntity.mirroring = true
  Events.raiseFakeEventNamed("on_player_flipped_entity", {
    entity: luaEntity,
    player_index: ctx.player.index,
    horizontal: true,
  })

  const luaEntity2 = ctx.wp.getWorldEntity(chemPlant, 2)
  expect(luaEntity2?.mirroring).toBe(true)
})

test("mirroring an entity, via blueprint paste", () => {
  const chemPlant = ctx.buildEntity(1, {
    name: "chemical-plant",
    recipe: "light-oil-cracking",
  })
  const worldEntity = ctx.wp.getWorldEntity(chemPlant, 1)!
  worldEntity.mirroring = true
  Events.raiseFakeEventNamed("on_player_flipped_entity", {
    entity: worldEntity,
    player_index: ctx.player.index,
    horizontal: true,
  })

  const stack = ctx.player.cursor_stack!
  stack.clear()
  stack.set_stack("blueprint")

  stack.set_blueprint_entities([
    {
      entity_number: 1,
      position: [0, 0],
      name: "chemical-plant",
      recipe: "heavy-oil-cracking",
    },
  ])

  ctx.player.teleport([0, 0], ctx.surfaces[0])

  ctx.player.build_from_cursor({ position: chemPlant.position, mirror: false })
  expect(ctx.wp.getWorldEntity(chemPlant, 1)?.mirroring).toBe(false)
  expect(ctx.wp.getWorldEntity(chemPlant, 2)?.mirroring).toBe(false)
})

// 2.1 added mirroring to inserters and mining drills. The mod's mirror handling is generic
// (save via create_blueprint, apply via LuaEntity.mirroring), so these should round-trip with
// no type-specific code.
test.each(["inserter", "burner-mining-drill"])("mirroring a %s", (name) => {
  const entity = ctx.buildEntity(1, { name })
  const luaEntity = ctx.wp.getWorldEntity(entity, 1)
  assert(luaEntity)
  luaEntity.mirroring = true
  Events.raiseFakeEventNamed("on_player_flipped_entity", {
    entity: luaEntity,
    player_index: ctx.player.index,
    horizontal: true,
  })

  expect(ctx.wp.getWorldEntity(entity, 2)?.mirroring).toBe(true)
  ctx.assertEntityCorrect(entity, false)
})

test("pasting a rotated assembler", () => {
  ctx.player.cursor_stack!.set_stack("blueprint")
  ctx.player.cursor_stack!.set_blueprint_entities([
    {
      entity_number: 1,
      position: [0, 0],
      name: "assembling-machine-2",
      recipe: "concrete",
      direction: defines.direction.east,
    },
  ])

  ctx.player.teleport([0, 0], ctx.surfaces[0])
  ctx.player.build_from_cursor({ position: [0.5, 0.5] })

  const asm2s = ctx.surfaces[1].find_entities_filtered({
    name: "assembling-machine-2",
    position: [0.5, 0.5],
  })
  expect(asm2s).toHaveLength(1)
  const asm2 = asm2s[0]

  const projectAsm2 = ctx.project.content.findCompatibleWithLuaEntity(asm2, nil, 2)
  expect(projectAsm2).toBeAny()
  expect(projectAsm2?.direction).toBe(defines.direction.east)

  expect(asm2.direction).toBe(defines.direction.east)
})
