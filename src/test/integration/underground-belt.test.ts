// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BlueprintEntity, LuaEntity, UndergroundBeltBlueprintEntity } from "factorio:runtime"
import expect from "tstl-expect"
import { Prototypes } from "../../constants"
import { UndergroundBeltEntity } from "../../entity/Entity"
import { assert, Events } from "../../lib"
import { Pos } from "../../lib/geometry"
import { ProjectEntity, StageNumber, UndergroundBeltProjectEntity } from "../../project/content/ProjectEntity"
import { findUndergroundPair } from "../../project/content/underground-belt"
import { getProjectServices } from "../../project/project-services"
import { setupEntityIntegrationTest } from "./integration-test-util"

const ctx = setupEntityIntegrationTest()
const pos = Pos(10.5, 10.5)

describe.each(["input", "output"] as const)("snapping to an %s underground", (westType) => {
  const expectedDirection = westType == "input" ? defines.direction.east : defines.direction.west
  const eastType = westType == "input" ? "output" : "input"
  let westUnderground: ProjectEntity<UndergroundBeltBlueprintEntity>
  before_each(() => {
    westUnderground = ctx.buildEntity(4, {
      name: "underground-belt",
      direction: expectedDirection,
      type: westType,
      position: pos.minus(Pos(1, 0)),
    })
    ctx.assertEntityCorrect(westUnderground, false)
  })

  test("placing underground", () => {
    const placedUnderground = ctx.buildEntity<UndergroundBeltBlueprintEntity>(3, {
      name: "underground-belt",
      direction: defines.direction.west,
      type: "input",
    })
    expect(placedUnderground.direction).toBe(expectedDirection)
    expect(placedUnderground.firstValue.type).toBe(eastType)
    ctx.assertEntityCorrect(placedUnderground, false)
    expect(westUnderground.direction).toBe(expectedDirection)
    expect(westUnderground.firstValue.type).toBe(westType)

    expect(ctx.wp.getWorldEntity(westUnderground, 4)!.underground_belt_neighbour).toEqual(
      ctx.wp.getWorldEntity(placedUnderground, 4)!,
    )
  })
  test("pasting underground", () => {
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities([
      {
        name: "underground-belt",
        direction: defines.direction.west,
        type: "input",
        entity_number: 1,
        position: Pos(0.5, 0.5),
      },
    ])
    ctx.player.teleport(pos, ctx.surfaces[3 - 1])

    ctx.player.build_from_cursor({
      position: pos,
      build_mode: defines.build_mode.forced,
    })

    const ghost = ctx.surfaces[3 - 1].find_entity("entity-ghost", pos)
    expect(ghost).toBeNil()

    const builtEntity = ctx.surfaces[3 - 1].find_entity("underground-belt", pos)!
    expect(builtEntity).toBeAny()
    expect(builtEntity.direction).toBe(expectedDirection)
    expect(builtEntity.belt_to_ground_type).toBe(eastType)

    const entity = ctx.project.content.findCompatibleWithLuaEntity(builtEntity, nil, 3) as UndergroundBeltProjectEntity
    expect(entity).toBeAny()
    expect(entity.isUndergroundBelt()).toBe(true)
    expect(entity.direction).toBe(expectedDirection)
    expect(entity.firstValue.type).toBe(eastType)
  })
})

describe("underground belt inconsistencies", () => {
  describe("left, high middle, right", () => {
    let leftUnderground: ProjectEntity<UndergroundBeltEntity>
    let rightUnderground: ProjectEntity<BlueprintEntity>
    let middleUnderground: ProjectEntity<BlueprintEntity>
    before_each(() => {
      leftUnderground = ctx.buildEntity(1, {
        name: "underground-belt",
        type: "input",
        direction: defines.direction.east,
        position: pos.add(-1, 0),
      }) as ProjectEntity<UndergroundBeltEntity>
      rightUnderground = ctx.buildEntity(1, {
        name: "underground-belt",
        type: "output",
        direction: defines.direction.east,
        position: pos.add(1, 0),
      })
      middleUnderground = ctx.buildEntity(2, {
        name: "underground-belt",
        type: "output",
        direction: defines.direction.east,
        position: pos,
      })
      const leftStage1 = ctx.wp.getWorldEntity(leftUnderground, 1)
      assert(leftStage1)
      expect(leftStage1.underground_belt_neighbour).toBeAny().and.toEqual(ctx.wp.getWorldEntity(rightUnderground, 1))
      expect(ctx.wp.getWorldEntity(leftUnderground, 2)?.underground_belt_neighbour)
        .toBeAny()
        .and.toEqual(ctx.wp.getWorldEntity(middleUnderground, 2))

      const leftStage2 = ctx.wp.getWorldEntity(leftUnderground, 2)
      assert(leftStage2)
      const middleStage2 = ctx.wp.getWorldEntity(middleUnderground, 2)
      assert(middleStage2)

      expect(leftStage2.underground_belt_neighbour).toEqual(middleStage2)
      expect(ctx.wp.hasErrorAt(middleUnderground, 2)).toBe(false)

      expect(findUndergroundPair(ctx.project.content, leftUnderground, 1)).toBe(rightUnderground)
    })
    test("when flipping a left paired with multiple undergrounds, error is shown in stage where left flip failed", () => {
      const leftStage1 = ctx.wp.getWorldEntity(leftUnderground, 1)!
      leftStage1.rotate({ by_player: ctx.player })

      expect(leftUnderground).toMatchTable({
        firstValue: { type: "output" },
        direction: defines.direction.west,
      })
      expect(rightUnderground).toMatchTable({
        firstValue: { type: "input" },
        direction: defines.direction.west,
      })
      expect(middleUnderground).toMatchTable({
        firstValue: { type: "output" },
        direction: defines.direction.east,
      })

      expect(ctx.wp.getWorldEntity(leftUnderground, 1)).toMatchTable({
        direction: defines.direction.west,
        belt_to_ground_type: "output",
      })
      expect(ctx.wp.getWorldEntity(rightUnderground, 1)).toMatchTable({
        direction: defines.direction.west,
        belt_to_ground_type: "input",
      })
      expect(ctx.wp.getWorldEntity(leftUnderground, 2)).toMatchTable({
        direction: defines.direction.east,
        belt_to_ground_type: "input",
      })
      expect(ctx.wp.hasErrorAt(leftUnderground, 2)).toBe(true)

      ctx.assertEntityCorrect(leftUnderground, 2)
      ctx.assertEntityCorrect(rightUnderground, false)
      ctx.assertEntityCorrect(middleUnderground, false)
    })
    test("when flipping middle, middle succeeds, but error is shown in left where the flip failed", () => {
      const middle = ctx.wp.getWorldEntity(middleUnderground, 2)!
      middle.rotate({ by_player: ctx.player })

      expect(leftUnderground).toMatchTable({
        firstValue: { type: "output" },
        direction: defines.direction.west,
      })
      expect(middleUnderground).toMatchTable({
        firstValue: { type: "input" },
        direction: defines.direction.west,
      })
      expect(rightUnderground).toMatchTable({
        firstValue: { type: "output" },
        direction: defines.direction.east,
      })

      expect(ctx.wp.getWorldEntity(leftUnderground, 1)).toMatchTable({
        direction: defines.direction.east,
        belt_to_ground_type: "input",
      })
      expect(ctx.wp.hasErrorAt(leftUnderground, 1)).toBe(true)

      expect(ctx.wp.getWorldEntity(leftUnderground, 2)).toMatchTable({
        direction: defines.direction.west,
        belt_to_ground_type: "output",
      })

      ctx.assertEntityCorrect(leftUnderground, 1)
      ctx.assertEntityCorrect(rightUnderground, false)
      ctx.assertEntityCorrect(middleUnderground, false)
    })
    test("when flipping an underground to correct error, also flips its pair", () => {
      const leftStage1 = ctx.wp.getWorldEntity(leftUnderground, 1)!
      leftStage1.rotate({ by_player: ctx.player })

      const leftStage2 = ctx.wp.getWorldEntity(leftUnderground, 2)!
      expect(leftStage2).toMatchTable({
        direction: defines.direction.east,
        belt_to_ground_type: "input",
      })
      leftStage2.rotate({ by_player: ctx.player })

      expect(leftUnderground).toMatchTable({
        firstValue: { type: "output" },
        direction: defines.direction.west,
      })
      expect(rightUnderground).toMatchTable({
        firstValue: { type: "input" },
        direction: defines.direction.west,
      })
      expect(middleUnderground).toMatchTable({
        firstValue: { type: "input" },
        direction: defines.direction.west,
      })

      expect(ctx.wp.getWorldEntity(leftUnderground, 1)).toMatchTable({
        direction: defines.direction.west,
        belt_to_ground_type: "output",
      })
      expect(ctx.wp.getWorldEntity(leftUnderground, 2)).toMatchTable({
        direction: defines.direction.west,
        belt_to_ground_type: "output",
      })
      expect(ctx.wp.getWorldEntity(middleUnderground, 2)).toMatchTable({
        direction: defines.direction.west,
        belt_to_ground_type: "input",
      })

      ctx.assertEntityCorrect(leftUnderground, false)
      ctx.assertEntityCorrect(rightUnderground, false)
      ctx.assertEntityCorrect(middleUnderground, false)
    })
    test("when deleting an underground causing old pair to flip, updates highlights on old pair", () => {
      getProjectServices(ctx.project).mutator.setEntityFirstStage(middleUnderground, 1)

      ctx.wp.getWorldEntity(middleUnderground, 1)!.rotate({ by_player: ctx.player })
      expect(middleUnderground).toMatchTable({
        firstValue: { type: "input" },
        direction: defines.direction.west,
      })
      expect(leftUnderground).toMatchTable({
        firstValue: { type: "output" },
        direction: defines.direction.west,
      })
      ctx.assertEntityCorrect(middleUnderground, false)
      ctx.assertEntityCorrect(leftUnderground, false)

      ctx.player.mine_entity(ctx.wp.getWorldEntity(middleUnderground, 1)!, true)

      expect(ctx.project.content.hasEntity(middleUnderground)).toBe(false)

      expect(ctx.wp.hasErrorAt(leftUnderground, 1)).toBe(true)

      ctx.assertEntityCorrect(leftUnderground, 1)
      ctx.assertEntityCorrect(rightUnderground, false)
    })
  })
  describe.each([
    { label: "left, broken right", hasMiddle: false },
    { label: "left, middle, broken right", hasMiddle: true },
  ])("$label", ({ hasMiddle }) => {
    let leftUnderground: ProjectEntity<BlueprintEntity>
    let rightUnderground: ProjectEntity<UndergroundBeltEntity>
    let leftWorldEntity: LuaEntity
    before_each(() => {
      leftUnderground = ctx.buildEntity(1, {
        name: "underground-belt",
        type: "input",
        direction: defines.direction.east,
      })

      if (hasMiddle) {
        const middle = ctx.buildEntity(1, {
          name: "underground-belt",
          type: "output",
          direction: defines.direction.east,
          position: pos.add(1, 0),
        })
        ctx.wp.entityStorage.deleteAllOfType(middle, "worldOrPreviewEntity")
      }
      rightUnderground = ctx.buildEntity<UndergroundBeltBlueprintEntity>(1, {
        name: "underground-belt",
        type: "output",
        direction: defines.direction.east,
        position: pos.add(2, 0),
      })
      leftWorldEntity = ctx.wp.getWorldEntity(leftUnderground, 1)!
      expect(leftWorldEntity).toMatchTable({
        belt_to_ground_type: "input",
        direction: defines.direction.east,
        underground_belt_neighbour: ctx.wp.getWorldEntity(rightUnderground, 1)!,
      })
      const { mutator } = getProjectServices(ctx.project)
      mutator.transaction(() => {
        mutator.setEntityDirection(rightUnderground, defines.direction.west)
        mutator.setTypeProperty(rightUnderground, "input")
      })

      expect(ctx.wp.hasErrorAt(rightUnderground, 1)).toBe(true)
      expect(ctx.wp.hasErrorAt(rightUnderground, 2)).toBe(true)
      ctx.assertEntityCorrect(rightUnderground, 1)
    })
    test("the broken underground stays broken if every stage is updated, as its neighbour is right", () => {
      getProjectServices(ctx.project).mutator.markDirty(rightUnderground)
      ctx.assertEntityCorrect(leftUnderground, false)
      ctx.assertEntityCorrect(rightUnderground, 1)
    })
    test("flipping an underground with a pair with error updates highlight on pair", () => {
      ctx.wp.getWorldEntity(leftUnderground, 1)!.rotate({ by_player: ctx.player })
      expect(leftUnderground).toMatchTable({
        firstValue: { type: "output" },
        direction: defines.direction.west,
      })
      expect(rightUnderground).toMatchTable({
        firstValue: { type: "input" },
        direction: defines.direction.west,
      })

      ctx.assertEntityCorrect(leftUnderground, false)
      ctx.assertEntityCorrect(rightUnderground, false)
    })
    if (!hasMiddle) {
      test("flipping the broken underground at a higher stage is reverted, and it stays broken", () => {
        ctx.wp.getWorldEntity(rightUnderground, 2)!.rotate({ by_player: ctx.player })
        expect(leftUnderground).toMatchTable({ firstValue: { type: "input" }, direction: defines.direction.east })
        expect(rightUnderground).toMatchTable({ firstValue: { type: "input" }, direction: defines.direction.west })
        for (const stage of [1, 2]) {
          expect(ctx.wp.getWorldEntity(leftUnderground, stage)).toMatchTable({ belt_to_ground_type: "input" })
          expect(ctx.wp.getWorldEntity(rightUnderground, stage)).toMatchTable({ belt_to_ground_type: "output" })
        }
        ctx.assertEntityCorrect(leftUnderground, false)
        ctx.assertEntityCorrect(rightUnderground, 1)
      })
    }
    test("flipping pair with broken underground at higher stage still disallows rotation", () => {
      const leftWorldEntity2 = ctx.wp.getWorldEntity(leftUnderground, 2)!
      leftWorldEntity2.rotate({ by_player: ctx.player })
      expect(leftUnderground).toMatchTable({
        firstValue: { type: "input" },
        direction: defines.direction.east,
      })
      expect(rightUnderground).toMatchTable({
        firstValue: { type: "input" },
        direction: defines.direction.west,
      })
      expect(ctx.wp.getWorldEntity(leftUnderground, 1)).toMatchTable({
        belt_to_ground_type: "input",
        direction: defines.direction.east,
      })
      expect(ctx.wp.getWorldEntity(leftUnderground, 2)).toMatchTable({
        belt_to_ground_type: "input",
        direction: defines.direction.east,
      })
      expect(ctx.wp.getWorldEntity(rightUnderground, 2)).toMatchTable({
        belt_to_ground_type: "output",
        direction: defines.direction.east,
      })
      expect(ctx.wp.hasErrorAt(rightUnderground, 1)).toBe(true)
      expect(ctx.wp.hasErrorAt(rightUnderground, 2)).toBe(true)

      ctx.assertEntityCorrect(leftUnderground, false)
      ctx.assertEntityCorrect(rightUnderground, 1)
    })
  })
  test("marking a broken underground dirty fixes it", () => {
    const underground = ctx.buildEntity(1, {
      name: "underground-belt",
      type: "input",
      direction: defines.direction.east,
    })
    assert(ctx.wp.getWorldEntity(underground, 1)!.rotate())
    getProjectServices(ctx.project).mutator.markDirty(underground, 1)
    expect(underground).toMatchTable({
      firstValue: { type: "input" },
      direction: defines.direction.east,
    })
    ctx.assertEntityCorrect(underground, false)
  })
  test("using cleanup tool on a broken underground fixes it", () => {
    const underground = ctx.buildEntity(1, {
      name: "underground-belt",
      type: "input",
      direction: defines.direction.east,
    })
    assert(ctx.wp.getWorldEntity(underground, 1)!.rotate())
    ctx.useTool("on_player_selected_area", Prototypes.CleanupTool, [ctx.wp.getWorldEntity(underground, 1)!])
    expect(underground).toMatchTable({
      firstValue: { type: "input" },
      direction: defines.direction.east,
    })
    ctx.assertEntityCorrect(underground, false)
  })
  test("using cleanup tool on broken pair fixes it", () => {
    const left = ctx.buildEntity(1, {
      name: "underground-belt",
      type: "input",
      direction: defines.direction.east,
    })
    const right = ctx.buildEntity(1, {
      name: "underground-belt",
      type: "output",
      direction: defines.direction.east,
      position: pos.add(1, 0),
    })
    assert(ctx.wp.getWorldEntity(left, 1)!.rotate())
    expect(ctx.wp.hasErrorAt(right, 1)).toBe(true)

    ctx.useTool("on_player_selected_area", Prototypes.CleanupTool, [ctx.wp.getWorldEntity(left, 1)!])

    ctx.assertEntityCorrect(left, false)
    ctx.assertEntityCorrect(right, false)
  })

  describe("pasting an underground", () => {
    before_each(() => {
      const stack = ctx.player.cursor_stack!
      stack.set_stack("blueprint")
      stack.set_blueprint_entities([
        {
          name: "underground-belt",
          type: "input",
          direction: defines.direction.west,
          entity_number: 1,
          position: Pos(0.5, 0.5),
        },
      ])
      ctx.player.teleport(pos, ctx.surfaces[0])
    })
    test("pasting an underground belt adds it", () => {
      ctx.player.build_from_cursor({
        position: pos.add(2, 0),
      })

      const builtEntity = ctx.surfaces[0].find_entity("underground-belt", pos.add(2, 0))!
      expect(builtEntity).toBeAny()

      const projEntity = ctx.project.content.findCompatibleWithLuaEntity(
        builtEntity,
        nil,
        1,
      ) as UndergroundBeltProjectEntity
      expect(projEntity).toBeAny()
      expect(projEntity).toMatchTable({
        firstValue: { type: "input" },
        direction: defines.direction.west,
      })
    })

    test.each([
      { label: "with none between", hasMiddle: false },
      { label: "past a middle one", hasMiddle: true },
    ])("pasting an underground belt that gets flipped adds it, $label", ({ hasMiddle }) => {
      ctx.buildEntity(1, {
        name: "underground-belt",
        type: "input",
        direction: defines.direction.east,
      })
      if (hasMiddle) {
        const entity = ctx.buildEntity(1, {
          name: "underground-belt",
          type: "output",
          direction: defines.direction.east,
          position: pos.add(1, 0),
        })
        ctx.wp.entityStorage.deleteAllOfType(entity, "worldOrPreviewEntity")
      }
      ctx.player.build_from_cursor({
        position: pos.add(2, 0),
      })

      const builtEntity = ctx.surfaces[0].find_entity("underground-belt", pos.add(2, 0))!
      expect(builtEntity).toBeAny()

      const projEntity = ctx.project.content.findCompatibleWithLuaEntity(
        builtEntity,
        nil,
        1,
      ) as UndergroundBeltProjectEntity
      expect(projEntity).toBeAny()
      expect(projEntity).toMatchTable({
        firstValue: { type: "output" },
        direction: defines.direction.east,
      })
    })
  })

  describe("upgrading underground via blueprint paste", () => {
    let underground: UndergroundBeltProjectEntity
    before_each(() => {
      underground = ctx.buildEntity(1, {
        name: "underground-belt",
        type: "input",
        direction: defines.direction.east,
      }) as UndergroundBeltProjectEntity
      const stack = ctx.player.cursor_stack!
      stack.set_stack("blueprint")
      stack.set_blueprint_entities([
        {
          name: "fast-underground-belt",
          type: "input",
          direction: defines.direction.east,
          entity_number: 1,
          position: Pos(0.5, 0.5),
        },
        {
          name: "small-electric-pole",
          entity_number: 2,
          position: Pos(1.5, 1.5),
        },
      ])
      stack.blueprint_snap_to_grid = [1, 1]
      stack.blueprint_absolute_snapping = true
      ctx.player.teleport(pos, ctx.surfaces[0])
    })
    test("upgrades underground belt via paste", () => {
      ctx.player.build_from_cursor({ position: pos, build_mode: defines.build_mode.superforced })
      expect(underground).toMatchTable({
        firstValue: { name: "fast-underground-belt", type: "input" },
        direction: defines.direction.east,
      })
      expect(ctx.wp.getWorldEntity(underground, 1)).toMatchTable({
        name: "fast-underground-belt",
        belt_to_ground_type: "input",
        direction: defines.direction.east,
      })
    })
    test("upgrades underground in flipped direction", () => {
      ctx.wp.getWorldEntity(underground, 1)!.rotate({ by_player: ctx.player })
      ctx.player.build_from_cursor({ position: pos, build_mode: defines.build_mode.superforced })

      expect(underground).toMatchTable({
        firstValue: { name: "fast-underground-belt", type: "input" },
        direction: defines.direction.east,
      })
    })
    test("does not upgrade underground belt in wrong direction", () => {
      getProjectServices(ctx.project).mutator.setTypeProperty(underground, "output")
      ctx.player.build_from_cursor({ position: pos, build_mode: defines.build_mode.superforced })

      expect(underground).toMatchTable({
        firstValue: { name: "underground-belt", type: "output" },
        direction: defines.direction.east,
      })
    })
  })
})

test("dragging a belt over an underground belt in the opposite direction flips it and its pair", () => {
  const { east, west } = defines.direction
  const args = { name: "underground-belt", direction: east }
  const left = ctx.buildEntity(2, { ...args, type: "input" }) as UndergroundBeltProjectEntity
  const right = ctx.buildEntity(2, { ...args, type: "output", position: pos.add(1, 0) }) as UndergroundBeltProjectEntity
  ctx.player.teleport([0, 0], ctx.surfaces[1])
  ctx.player.cursor_stack!.set_stack("transport-belt")

  Events.raiseFakeEventNamed("on_pre_build", {
    player_index: ctx.player.index,
    position: right.position,
    created_by_moving: true,
    direction: west,
    build_mode: defines.build_mode.normal,
    flip_vertical: false,
    flip_horizontal: false,
    mirror: false,
  })

  expect(left).toMatchTable({ direction: west, firstValue: { type: "output" } })
  expect(right).toMatchTable({ direction: west, firstValue: { type: "input" } })
  ctx.assertEntityCorrect(left, false)
  ctx.assertEntityCorrect(right, false)
})

describe("upgrading with an upgrade planner", () => {
  const east = defines.direction.east
  function build(
    stage: StageNumber,
    x: number,
    type: "input" | "output",
    name: string,
    direction: defines.direction = east,
  ): UndergroundBeltProjectEntity {
    return ctx.buildEntity(stage, { name, type, direction, position: pos.add(x, 0) }) as UndergroundBeltProjectEntity
  }
  function upgrade(belt: UndergroundBeltProjectEntity, stage: StageNumber, target: string): void {
    ctx.wp.getWorldEntity(belt, stage)!.order_upgrade({ force: "player", target, player: ctx.player })
  }

  test("an upgrade that would change the pair is refused, and leaves no changes", () => {
    const left = build(1, 0, "input", "underground-belt")
    const right = build(2, 1, "output", "fast-underground-belt")
    const otherRight = build(1, 2, "output", "underground-belt")
    expect(findUndergroundPair(ctx.project.content, left, 2)).toBe(otherRight)

    upgrade(left, 2, "fast-underground-belt")

    expect(left.firstValue.name).toBe("underground-belt")
    expect(left.hasStageDiff()).toBe(false)
    expect(otherRight.firstValue.name).toBe("underground-belt")
    for (const belt of [left, right, otherRight]) ctx.assertEntityCorrect(belt, false)
  })

  test("a refused upgrade in the pair's first stage does not change the belt's first stage", () => {
    const left = build(1, 0, "input", "underground-belt")
    const right = build(2, 2, "output", "underground-belt")
    const blocking = build(1, 1, "output", "fast-underground-belt")

    upgrade(left, 2, "fast-underground-belt")

    expect(left.firstValue.name).toBe("underground-belt")
    expect(left.hasStageDiff()).toBe(false)
    for (const belt of [left, right, blocking]) ctx.assertEntityCorrect(belt, false)
  })

  test("a pair that starts in a later stage is upgraded there", () => {
    const left = build(1, 0, "input", "underground-belt")
    const right = build(3, 1, "output", "underground-belt")

    upgrade(left, 2, "fast-underground-belt")

    expect(left.firstValue.name).toBe("underground-belt")
    expect(left.getPropAtStage(2, "name")[0]).toBe("fast-underground-belt")
    expect(right.firstValue.name).toBe("fast-underground-belt")
    expect(right.hasStageDiff()).toBe(false)
    ctx.assertEntityCorrect(left, false)
    ctx.assertEntityCorrect(right, false)
  })

  describe("two belts of the same type that connect past a pair between them", () => {
    const { west } = defines.direction
    function expectOneHasError(belts: UndergroundBeltProjectEntity[], stage: StageNumber): void {
      expect(belts.filter((belt) => ctx.wp.hasErrorAt(belt, stage))).toHaveLength(1)
      for (const belt of belts) ctx.assertEntityCorrect(belt, ctx.wp.hasErrorAt(belt, stage) && stage)
    }

    test("once the pair is upgraded, the error is shown", () => {
      const left = build(1, 1, "input", "fast-underground-belt")
      const right = build(1, 3, "output", "fast-underground-belt")
      const outer = [build(2, 0, "input", "fast-underground-belt"), build(2, 5, "input", "fast-underground-belt", west)]
      for (const belt of outer) ctx.assertEntityCorrect(belt, false)

      upgrade(left, 1, "express-underground-belt")

      ctx.assertEntityCorrect(left, false)
      ctx.assertEntityCorrect(right, false)
      expectOneHasError(outer, 2)
    })

    test("once a stage that separated them is discarded, the error is shown", () => {
      const left = build(1, 1, "input", "express-underground-belt")
      const right = build(1, 3, "output", "express-underground-belt")
      upgrade(left, 2, "fast-underground-belt")
      const outer = [build(3, 0, "input", "fast-underground-belt"), build(3, 5, "input", "fast-underground-belt", west)]
      for (const belt of outer) ctx.assertEntityCorrect(belt, false)

      ctx.project.discardStage(2)

      ctx.assertEntityCorrect(left, false)
      ctx.assertEntityCorrect(right, false)
      expectOneHasError(outer, 2)
    })
  })

  test("cancelling the upgrade does not flip the belt after the errors are shown", () => {
    const slow = "underground-belt"
    const belts = [
      build(2, 0, "input", slow),
      build(3, 1, "input", slow, defines.direction.west),
      build(2, 3, "output", slow),
      build(3, 4, "output", "fast-underground-belt"),
    ]
    ctx.wp.getWorldEntity(belts[2], 2)!.rotate({ by_player: ctx.player })

    upgrade(belts[0], 3, "fast-underground-belt")

    for (const belt of belts) {
      const isShown = ctx.wp.entityStorage.get(belt, "errorOutline", 3) != nil
      expect(isShown).toBe(ctx.wp.hasErrorAt(belt, 3))
    }
  })
})

// A real (tracked) underground belt and an entity-ghost underground belt can pair with each other
// in the world. The ghost is not tracked by the mod (excludedTypes). These tests cover what happens
// when either member of such a mixed pair is flipped (rotated).
describe("flipping an underground paired with a ghost", () => {
  const east = defines.direction.east
  const west = defines.direction.west
  // real output(east) at pos, ghost input(east) one tile west -> they pair (tunnel runs east).
  const ghostPos = pos.add(-1, 0)
  let realEntity: UndergroundBeltProjectEntity
  let ghost: LuaEntity
  before_each(() => {
    realEntity = ctx.buildEntity(1, {
      name: "underground-belt",
      type: "output",
      direction: east,
      position: pos,
    }) as UndergroundBeltProjectEntity
    ghost = ctx.surfaces[0].create_entity({
      name: "entity-ghost",
      inner_name: "underground-belt",
      type: "input",
      direction: east,
      position: ghostPos,
      force: "player",
    })!
    expect(ghost).toBeAny()
    expect(ghost.type).toBe("entity-ghost")
    // they pair in the world, both ways
    const realWorld = ctx.wp.getWorldEntity(realEntity, 1)!
    expect(realWorld.underground_belt_neighbour).toEqual(ghost)
    expect(ghost.underground_belt_neighbour).toEqual(realWorld)
  })

  test("flipping the ghost also flips the real pair, and the mod registers it", () => {
    ghost.rotate({ by_player: ctx.player })

    const realWorld = ctx.wp.getWorldEntity(realEntity, 1)!
    // the game flipped the real underground along with the ghost
    expect(realWorld).toMatchTable({
      belt_to_ground_type: "input",
      direction: west,
    })
    // the mod must record the flip on the real underground's project entity
    expect(realEntity).toMatchTable({
      firstValue: { type: "input" },
      direction: west,
    })
    ctx.assertEntityCorrect(realEntity, false)
  })

  test("flipping the real underground leaves the ghost a ghost", () => {
    ctx.wp.getWorldEntity(realEntity, 1)!.rotate({ by_player: ctx.player })

    // the ghost must remain a ghost, not be revived/registered as a project entity
    const stillGhost = ctx.surfaces[0].find_entity("entity-ghost", ghostPos)
    expect(stillGhost).toBeAny()
    expect(ctx.project.content.findCompatibleEntity("underground-belt", ghostPos, nil, 1)).toBeNil()

    ctx.assertEntityCorrect(realEntity, false)
  })
})
