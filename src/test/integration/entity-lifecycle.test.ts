// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BlueprintEntity, LuaEntity } from "factorio:runtime"
import expect from "tstl-expect"
import { Prototypes } from "../../constants"
import { isPreviewEntity } from "../../entity/prototype-info"
import { saveEntity } from "../../entity/save-load"
import { Events } from "../../lib"
import { BBox, Pos } from "../../lib/geometry"
import { runEntireCurrentTask } from "../../lib/task"
import { InserterProjectEntity, ProjectEntity, StageNumber } from "../../project/content/ProjectEntity"
import { luaEntityPossiblyUpdated } from "../../project/event-handlers"
import { getProjectServices } from "../../project/project-services"
import { rebuildAllStages, rebuildStage } from "../../project/stage-operations"
import { newNilPlaceholder } from "../../utils/diff-value"
import { pressUndo } from "../undo-util"
import { applyDiffViaWorld, countWorldUpdates, setupEntityIntegrationTest } from "./integration-test-util"
import direction = defines.direction

const ctx = setupEntityIntegrationTest()
const pos = Pos(10.5, 10.5)

function kill(worldEntity: LuaEntity): void {
  worldEntity.destructible = true
  expect(worldEntity.die()).toBe(true)
}

describe.each([
  ["transport-belt", "fast-transport-belt", false, false],
  ["underground-belt", "fast-underground-belt", false, false],
  [
    "fast-inserter",
    "bulk-inserter",
    { override_stack_size: 2 },
    (e: LuaEntity): any => (e.inserter_stack_size_override = 2),
  ],
  [
    "assembling-machine-1",
    "assembling-machine-2",
    {
      recipe: "iron-gear-wheel",
      recipe_quality: "normal" as any,
    },
    (e: LuaEntity) => e.set_recipe("iron-gear-wheel"),
  ],
  [
    "wooden-chest",
    "iron-chest",
    { bar: 5 },
    (e: LuaEntity) => e.get_inventory(defines.inventory.chest)!.set_bar(5 + 1),
  ],
])("using %s, upgrade to %s", (name, upgradeName, diff, applyToEntity) => {
  let defaultName: string
  before_each(() => {
    defaultName = name
  })

  function createEntity(stage: StageNumber, args?: Partial<import("factorio:runtime").SurfaceCreateEntity>) {
    return ctx.createEntity(stage, { name: defaultName, ...args })
  }

  function buildEntity<T extends BlueprintEntity = BlueprintEntity>(
    stage: StageNumber,
    args?: Partial<import("factorio:runtime").SurfaceCreateEntity>,
  ) {
    return ctx.buildEntity<T>(stage, { name: defaultName, ...args })
  }

  test("can add a new entity", () => {
    const entity = buildEntity(3)
    ctx.assertEntityCorrect(entity, false)
  })

  test.each([3, 4])("is built again at once when it dies at stage %s", (stage) => {
    const entity = buildEntity(3)
    const worldEntity = ctx.wp.getWorldEntity(entity, stage)!
    kill(worldEntity)
    expect(worldEntity.valid).toBe(false)
    ctx.assertEntityCorrect(entity, false)
  })

  test("has error when entity cannot be placed at some stage", () => {
    createEntity(4, { name: "stone-wall" })
    const entity = buildEntity(3)
    expect(isPreviewEntity(ctx.wp.getWorldOrPreviewEntity(entity, 4)!)).toBe(true)
    ctx.assertEntityCorrect(entity, 4)
  })

  test("can fix an entity that could not be built with the cleanup tool", () => {
    const blocker = createEntity(4, { name: "stone-wall" })
    const entity = buildEntity(3)
    blocker.destroy()
    ctx.useTool("on_player_selected_area", Prototypes.CleanupTool, [ctx.wp.getWorldOrPreviewEntity(entity, 4)!])
    ctx.assertEntityCorrect(entity, false)
  })

  test("marking a stage dirty fixes an incorrect direction", () => {
    const entity = buildEntity(3)
    ctx.wp.getWorldOrPreviewEntity(entity, 4)!.direction = direction.north

    getProjectServices(ctx.project).mutator.markDirty(entity, 4)
    ctx.assertEntityCorrect(entity, false)
  })

  test("can move entity by replacing preview", () => {
    const entity = buildEntity(3)
    const newEntity = buildEntity(2)
    expect(newEntity).toBe(entity)
    expect(entity.firstStage).toBe(2)
    ctx.assertEntityCorrect(entity, false)
  })

  test("will disallow entity deletion at a higher stage", () => {
    const entity = buildEntity(3)
    const worldEntity = ctx.wp.getWorldEntity(entity, 4)!
    worldEntity.mine({
      force: true,
      ignore_minable: true,
      raise_destroyed: true,
    })
    expect(worldEntity.valid).toBe(false)
    after_ticks(1, () => ctx.assertEntityCorrect(entity, false))
  })

  test("can delete entity at first stage", () => {
    const entity = buildEntity(3)
    const worldEntity = ctx.wp.getWorldEntity(entity, 3)!
    ctx.player.mine_entity(worldEntity, true)
    expect(worldEntity.valid).toBe(false)
    ctx.assertEntityNotPresent(entity)
  })

  describe("moving a stage limit past an error or a change", () => {
    function buildWithErrorAt(stage: StageNumber): ProjectEntity {
      const blocker = createEntity(stage, { name: "stone-wall" })
      const entity = buildEntity(2)
      expect(ctx.wp.hasErrorAt(entity, stage)).toBe(true)
      blocker.destroy()
      return entity
    }
    test("last stage, with an error", () => {
      const entity = buildWithErrorAt(4)
      getProjectServices(ctx.project).mutator.setEntityLastStage(entity, 3)
      ctx.assertEntityCorrect(entity, false)
    })
    test("first stage, with an error", () => {
      const entity = buildEntity(2)
      ctx.wp.getWorldEntity(entity, 2)!.destroy()
      const blocker = createEntity(2, { name: "stone-wall" })
      getProjectServices(ctx.project).mutator.markDirty(entity, 2)
      blocker.destroy()
      expect(ctx.wp.hasErrorAt(entity, 2)).toBe(true)
      getProjectServices(ctx.project).mutator.setEntityFirstStage(entity, 3)
      ctx.assertEntityCorrect(entity, false)
    })
    test("last stage, with changes", () => {
      const entity = buildEntity(2)
      getProjectServices(ctx.project).mutator.applyEntityUpgrade(entity, 3, { name: upgradeName })
      getProjectServices(ctx.project).mutator.applyEntityUpgrade(entity, 5, { name })
      getProjectServices(ctx.project).mutator.setEntityLastStage(entity, 4)
      ctx.assertEntityCorrect(entity, false)
    })
    test("first stage, with changes", () => {
      const entity = buildEntity(2)
      getProjectServices(ctx.project).mutator.applyEntityUpgrade(entity, 3, { name: upgradeName })
      getProjectServices(ctx.project).mutator.applyEntityUpgrade(entity, 5, { name })
      getProjectServices(ctx.project).mutator.setEntityFirstStage(entity, 4)
      ctx.assertEntityCorrect(entity, false)
    })
  })

  test("can force delete an entity at any stage", () => {
    const entity = buildEntity(3)
    getProjectServices(ctx.project).mutator.applyEntityUpgrade(entity, 4, { name: upgradeName })
    ctx.useTool("on_player_selected_area", Prototypes.ForceDeleteTool, [ctx.wp.getWorldEntity(entity, 4)!])
    ctx.assertEntityNotPresent(entity)
  })

  test("can upgrade at first stage via fast replace", () => {
    const dir = direction.east
    const entity = buildEntity(3)
    ctx.player.teleport(ctx.player.position, ctx.project.surfaces.getSurface(3))
    ctx.player.cursor_stack!.set_stack(upgradeName)
    ctx.player.build_from_cursor({ position: pos, direction: dir })

    expect(entity.firstValue.name).toBe(upgradeName)
    expect(entity.hasStageDiff()).toBe(false)

    ctx.assertEntityCorrect(entity, false)
  })

  test("can create upgrade", () => {
    const entity = buildEntity(3)
    const worldEntity = ctx.wp.getWorldEntity(entity, 4)!
    worldEntity.order_upgrade({
      force: worldEntity.force,
      target: upgradeName,
      player: ctx.player,
    })

    expect(entity.firstValue.name).toBe(name)
    expect(entity.getStageDiff(4)).toEqual({ name: upgradeName, quality: newNilPlaceholder() })
    expect(ctx.wp.getWorldEntity(entity, 4)!.name).toBe(upgradeName)
    expect(ctx.wp.getWorldEntity(entity, 5)!.name).toBe(upgradeName)
    ctx.assertEntityCorrect(entity, false)
  })

  test("upgrading entities still updates error entity previews", () => {
    createEntity(5, { name: "stone-wall" })
    const entity = buildEntity(3)

    let preview = ctx.wp.getWorldOrPreviewEntity(entity, 5)!
    expect(isPreviewEntity(preview)).toBe(true)
    expect(preview.name).toBe(Prototypes.PreviewEntityPrefix + name)

    ctx.assertEntityCorrect(entity, 5)

    ctx.wp.getWorldOrPreviewEntity(entity, 4)!.order_upgrade({
      force: "player",
      target: upgradeName,
      player: ctx.player,
    })

    preview = ctx.wp.getWorldOrPreviewEntity(entity, 5)!
    expect(isPreviewEntity(preview)).toBe(true)
    expect(preview.name).toBe(Prototypes.PreviewEntityPrefix + upgradeName)

    ctx.assertEntityCorrect(entity, 5)
  })

  test("can move entity up", () => {
    const entity = buildEntity(3)
    ctx.useTool("on_player_reverse_selected_area", Prototypes.StageMoveTool, [
      ctx.wp.getWorldOrPreviewEntity(entity, 4)!,
    ])
    expect(entity.firstStage).toBe(4)
    ctx.assertEntityCorrect(entity, false)
  })

  test("can move entity down", () => {
    const entity = buildEntity(3)
    ctx.useTool("on_player_reverse_selected_area", Prototypes.StageMoveTool, [
      ctx.wp.getWorldOrPreviewEntity(entity, 2)!,
    ])
    expect(entity.firstStage).toBe(2)
    ctx.assertEntityCorrect(entity, false)
  })

  if (diff) {
    const applyDiff = applyToEntity || error("applyToEntity not set")
    const keys = Object.keys(diff)

    function buildWithDiffAt4(): ProjectEntity<BlueprintEntity> {
      const entity = buildEntity(3)
      applyDiffViaWorld(ctx.wp, entity, 4, applyDiff)
      expect(entity.getStageDiff(4)).toEqual(diff)
      return entity
    }

    test("can update value at first stage from world", () => {
      const entity = buildEntity(3)
      const worldEntity = ctx.wp.getWorldEntity(entity, 3)!
      applyDiff(worldEntity)
      luaEntityPossiblyUpdated(worldEntity, nil)
      expect(entity.firstValue).toMatchTable(diff)
      ctx.assertEntityCorrect(entity, false)
    })

    test("updating higher value from world", () => {
      const entity = buildEntity(3)
      const worldEntity = ctx.wp.getWorldEntity(entity, 4)!
      applyDiff(worldEntity)
      luaEntityPossiblyUpdated(worldEntity, nil)
      expect(entity.firstValue).not.toMatchTable(diff)
      expect(entity.hasStageDiff(4)).toBe(true)
      expect(entity.getStageDiff(4)).toEqual(diff)

      ctx.assertEntityCorrect(entity, false)
    })

    test("refreshing and rebuilding an entity with diffs", () => {
      const entity = buildEntity(2)
      getProjectServices(ctx.project).mutator.applyEntityUpgrade(entity, 5, { name: upgradeName })
      applyDiffViaWorld(ctx.wp, entity, 3, applyDiff)
      getProjectServices(ctx.project).mutator.markDirty(entity)
      for (const stage of $range(1, 6)) {
        getProjectServices(ctx.project).mutator.markDirty(entity, stage)
        ctx.assertEntityCorrect(entity, false)
      }
      for (const stage of $range(1, 6)) {
        getProjectServices(ctx.project).mutator.markForRebuild(entity, stage)
        ctx.assertEntityCorrect(entity, false)
      }
      for (const stage of $range(1, 6)) {
        rebuildStage(ctx.project.getStage(stage)!)
        ctx.assertEntityCorrect(entity, false)
      }
      rebuildAllStages(ctx.project)
      runEntireCurrentTask()
      ctx.assertEntityCorrect(entity, false)
    })

    test("resetProp", () => {
      const entity = buildWithDiffAt4()
      for (const key of keys) {
        ctx.project.getPlayerEdits().resetProp(entity, 4, key as keyof BlueprintEntity, ctx.player.index)
      }
      expect(entity.hasStageDiff()).toBe(false)
      expect(entity.firstValue).not.toMatchTable(diff)
      expect(entity.hasStageDiff()).toBe(false)
      ctx.assertEntityCorrect(entity, false)
    })

    test("movePropDown", () => {
      const entity = buildWithDiffAt4()
      for (const key of keys) {
        ctx.project.getPlayerEdits().movePropDown(entity, 4, key as keyof BlueprintEntity, ctx.player.index)
      }
      expect(entity.hasStageDiff()).toBe(false)
      expect(entity.firstValue).toMatchTable(diff)
      ctx.assertEntityCorrect(entity, false)
    })

    test("resetProp, all props", () => {
      const entity = buildWithDiffAt4()
      ctx.project.getPlayerEdits().resetProp(entity, 4, true, ctx.player.index)
      expect(entity.hasStageDiff()).toBe(false)
      expect(entity.firstValue).not.toMatchTable(diff)
      ctx.assertEntityCorrect(entity, false)
    })

    test("movePropDown, all props", () => {
      const entity = buildWithDiffAt4()
      ctx.project.getPlayerEdits().movePropDown(entity, 4, true, ctx.player.index)
      expect(entity.hasStageDiff()).toBe(false)
      expect(entity.firstValue).toMatchTable(diff)
      ctx.assertEntityCorrect(entity, false)
    })
  }
})

describe.each([
  ["transport-belt", direction.south],
  ["underground-belt", direction.west],
  ["fast-inserter", direction.south],
])("rotating %s", (name, rotatedDirection) => {
  test("is saved in the first stage", () => {
    const entity = ctx.buildEntity(3, { name })
    assert(ctx.wp.getWorldEntity(entity, 3)!.rotate({ by_player: ctx.player }))
    expect(entity.direction).toBe(rotatedDirection)
    ctx.assertEntityCorrect(entity, false)
  })

  test("is undone in a higher stage", () => {
    const entity = ctx.buildEntity(3, { name })
    const worldEntity = ctx.wp.getWorldEntity(entity, 4)!
    worldEntity.rotatable = true
    assert(worldEntity.rotate({ by_player: ctx.player }))
    expect(entity.direction).toBe(direction.east)
    ctx.assertEntityCorrect(entity, false)
  })
})

test("rotating a loader also saves its type", () => {
  const entity = ctx.buildEntity(3, { name: "loader", type: "input", position: pos.add(0.5, 0) })
  assert(ctx.wp.getWorldEntity(entity, 3)!.rotate({ by_player: ctx.player }))
  expect(entity.firstValue).toMatchTable({ type: "output" })
  ctx.assertEntityCorrect(entity, false)
})

test("rotating an inserter with custom positions saves the rotated positions", () => {
  const entity = ctx.buildEntity(3)
  assume<InserterProjectEntity>(entity)
  getProjectServices(ctx.project).mutator.setInserterPositions(entity, Pos(-1, 0), Pos(1, 0))
  const worldEntity = ctx.wp.getWorldEntity(entity, 3)!
  const { pickup_position } = worldEntity
  assert(worldEntity.rotate({ by_player: ctx.player }))

  expect(worldEntity.pickup_position).not.toEqual(pickup_position)
  expect(entity.firstValue).toMatchTable({
    pickup_position: Pos.minus(worldEntity.pickup_position, worldEntity.position),
    drop_position: Pos.minus(worldEntity.drop_position, worldEntity.position),
  })
})

describe("multi-stage propagation", () => {
  test("entity at stage 1 has correct world entities at all stages", () => {
    const entity = ctx.buildEntity(1)
    for (const stage of $range(1, 6)) {
      const worldEntity = ctx.wp.getWorldEntity(entity, stage)
      expect(worldEntity).toBeAny()
      expect(isPreviewEntity(worldEntity!)).toBe(false)
      const [savedValue] = saveEntity(worldEntity!)
      expect(savedValue).toEqual(entity.getValueAtStage(stage))
    }
    ctx.assertEntityCorrect(entity, false)
  })

  test("modify at stage 3 propagates to stages 3-6 only", () => {
    const entity = ctx.buildEntity(1)
    const originalValue = entity.getValueAtStage(1)!

    const worldEntity3 = ctx.wp.getWorldEntity(entity, 3)!
    worldEntity3.inserter_stack_size_override = 2
    luaEntityPossiblyUpdated(worldEntity3, nil)

    for (const stage of $range(1, 2)) {
      const [savedValue] = saveEntity(ctx.wp.getWorldEntity(entity, stage)!)
      expect(savedValue).toEqual(originalValue)
    }
    const modifiedValue = entity.getValueAtStage(3)!
    for (const stage of $range(3, 6)) {
      const [savedValue] = saveEntity(ctx.wp.getWorldEntity(entity, stage)!)
      expect(savedValue).toEqual(modifiedValue)
    }
    ctx.assertEntityCorrect(entity, false)
  })

  test("entity with lastStage has world entities only up to lastStage", () => {
    const entity = ctx.buildEntity(1)
    ctx.useTool("on_player_selected_area", Prototypes.StageDeconstructTool, [ctx.wp.getWorldEntity(entity, 4)!])
    expect(entity.lastStage).toBe(3)

    for (const stage of $range(1, 3)) {
      expect(ctx.wp.getWorldEntity(entity, stage)).toBeAny()
    }
    for (const stage of $range(4, 6)) {
      expect(ctx.wp.getWorldOrPreviewEntity(entity, stage)).toBeNil()
    }
    ctx.assertEntityCorrect(entity, false)
  })
})

test("using stage delete tool", () => {
  const entity = ctx.buildEntity(1, { name: "inserter", position: pos, direction: direction.west })
  ctx.useTool("on_player_selected_area", Prototypes.StageDeconstructTool, [ctx.wp.getWorldEntity(entity, 3)!])

  expect(entity.lastStage).toBe(2)
  ctx.assertEntityCorrect(entity, false)
})

test("using stage delete tool alt select", () => {
  const entity = ctx.buildEntity(1, { name: "inserter", position: pos, direction: direction.west })
  ctx.useTool("on_player_selected_area", Prototypes.StageDeconstructTool, [ctx.wp.getWorldEntity(entity, 4)!])

  ctx.useTool("on_player_alt_selected_area", Prototypes.StageDeconstructTool, [ctx.wp.getWorldEntity(entity, 3)!])

  expect(entity.lastStage).toBe(nil)
  ctx.assertEntityCorrect(entity, false)

  pressUndo(ctx.player)

  expect(entity.lastStage).toBe(3)
})

describe("mined at a later stage", () => {
  function mine(entity: LuaEntity): void {
    entity.minable_flag = true
    assert(ctx.player.mine_entity(entity, true), "not mined")
    expect(entity.valid).toBe(false)
  }

  test("several wired poles, one after the other: all are rebuilt, with wires", () => {
    const positions = [pos, pos.add(3, 0), pos.add(6, 0)]
    const poles = positions.map((position) => ctx.buildEntity(2, { name: "small-electric-pole", position }))
    expect(poles[1].wireConnections).toBeAny()
    for (const pole of poles) mine(ctx.wp.getWorldEntity(pole, 4)!)

    for (const pole of poles) ctx.assertEntityCorrect(pole, false)
    after_ticks(2, () => {
      for (const pole of poles) ctx.assertEntityCorrect(pole, false)
    })
  })

  test("a pair of underground belts: both are rebuilt", () => {
    const args = { name: "underground-belt", direction: defines.direction.east }
    const left = ctx.buildEntity(2, { ...args, type: "input" })
    const right = ctx.buildEntity(2, { ...args, type: "output", position: pos.add(2, 0) })
    for (const entity of [left, right]) mine(ctx.wp.getWorldEntity(entity, 4)!)

    ctx.assertEntityCorrect(left, false)
    ctx.assertEntityCorrect(right, false)
    expect(ctx.wp.getWorldEntity(left, 4)!.underground_belt_neighbour).toEqual(ctx.wp.getWorldEntity(right, 4))
  })

  test("a deconstructed area: everything is rebuilt by the next tick", () => {
    const entities = [pos, pos.add(1, 0), pos.add(2, 0)].map((position) => ctx.buildEntity(2, { position }))
    const oldEntities = entities.map((entity) => ctx.wp.getWorldEntity(entity, 4)!)
    for (const oldEntity of oldEntities) oldEntity.minable_flag = true
    ctx.surfaces[3].deconstruct_area({ area: BBox.around(pos, 4), force: "player", player: ctx.player })
    for (const oldEntity of oldEntities) expect(oldEntity.valid).toBe(false)
    after_ticks(2, () => {
      for (const entity of entities) ctx.assertEntityCorrect(entity, false)
    })
  })
})

describe("an entity that dies", () => {
  /** Only for the entities that the mod builds. */
  let onBuilt: ((entity: LuaEntity) => void) | nil
  Events.script_raised_built((e) => onBuilt?.(e.entity))
  after_each(() => {
    onBuilt = nil
  })
  function useCleanupTool(entity: ProjectEntity, stage: StageNumber): void {
    ctx.useTool("on_player_selected_area", Prototypes.CleanupTool, [ctx.wp.getWorldOrPreviewEntity(entity, stage)!])
  }

  test("leaves no corpse or ghost behind", () => {
    const force = game.forces.player
    const oldValue = force.create_ghost_on_entity_death
    force.create_ghost_on_entity_death = true
    after_test(() => {
      force.create_ghost_on_entity_death = oldValue
    })
    const entity = ctx.buildEntity(3, { name: "assembling-machine-2" })
    kill(ctx.wp.getWorldEntity(entity, 4)!)
    after_ticks(2, () => {
      const type = ["corpse", "entity-ghost", "explosion"]
      expect(ctx.surfaces[3].find_entities_filtered({ type })).toEqual([])
      ctx.assertEntityCorrect(entity, false)
    })
  })

  test("gets its wires back, without new ones between its neighbours", () => {
    const poles = [0, 3, 6].map((x) => {
      ctx.buildByHand(1, "medium-electric-pole", pos.add(x, 0))
      return ctx.project.content.findCompatibleEntity("medium-electric-pole", pos.add(x, 0), 0, 1)!
    })
    for (const pole of poles) ctx.assertEntityCorrect(pole, false)
    kill(ctx.wp.getWorldEntity(poles[1], 2)!)
    for (const pole of poles) ctx.assertEntityCorrect(pole, false)
  })

  test("a pair of underground belts: both are built again", () => {
    const args = { name: "underground-belt", direction: direction.east }
    const left = ctx.buildEntity(2, { ...args, type: "input" })
    const right = ctx.buildEntity(2, { ...args, type: "output", position: pos.add(2, 0) })
    for (const belt of [left, right]) kill(ctx.wp.getWorldEntity(belt, 4)!)
    for (const belt of [left, right]) ctx.assertEntityCorrect(belt, false)
  })

  test("as another script kills it when it is built: is built a second time", () => {
    let numBuilt = 0
    onBuilt = (worldEntity) => {
      if (worldEntity.surface != ctx.surfaces[3]) return
      numBuilt++
      if (numBuilt == 1) kill(worldEntity)
    }
    const entity = ctx.buildEntity(3)
    expect(numBuilt).toBe(2)
    ctx.assertEntityCorrect(entity, false)
  })

  test("as another script kills it each time it is built: shows an error, until the cleanup tool is used", () => {
    onBuilt = (worldEntity) => {
      if (worldEntity.surface == ctx.surfaces[3]) kill(worldEntity)
    }
    const entity = ctx.buildEntity(3)
    ctx.assertEntityCorrect(entity, 4)
    onBuilt = nil
    after_ticks(1, () => {
      useCleanupTool(entity, 4)
      ctx.assertEntityCorrect(entity, false)
    })
  })

  test("as another script kills until nothing is left: shows an error", () => {
    const entity = ctx.buildEntity(3)
    const findAlive = () => ctx.surfaces[3].find_entities_filtered({ name: "inserter" })[0] as LuaEntity | nil
    let numKilled = 0
    for (let alive = findAlive(); alive && numKilled < 10; alive = findAlive()) {
      kill(alive)
      numKilled++
    }
    expect(numKilled).toBe(2)
    ctx.assertEntityCorrect(entity, 4)
  })

  test("in several ticks: is built again each time", () => {
    const entity = ctx.buildEntity(3)
    on_tick((tick) => {
      if (tick > 3) return done()
      kill(ctx.wp.getWorldEntity(entity, 4)!)
      ctx.assertEntityCorrect(entity, false)
    })
  })
})

test("clearing a surface rebuilds its entities, and shows nothing of those that end before its stage", () => {
  const entity = ctx.buildEntity(1, { position: pos })
  const ended = ctx.buildEntity(1, { position: pos.add(2, 0) })
  const later = ctx.buildEntity(5, { position: pos.add(4, 0) })
  getProjectServices(ctx.project).mutator.setEntityLastStage(ended, 2)
  ctx.surfaces[3].clear()
  after_ticks(2, () => {
    ctx.assertEntityCorrect(entity, false)
    ctx.assertEntityCorrect(ended, false)
    ctx.assertEntityCorrect(later, false)
  })
})

describe("error state lifecycle", () => {
  test("error elsewhere indicator appears at non-error stages and clears when error fixed", () => {
    const blocker = ctx.createEntity(4, { name: "stone-wall" })
    const entity = ctx.buildEntity(2)
    expect(ctx.wp.hasErrorAt(entity, 4)).toBe(true)

    for (const stage of $range(2, 6)) {
      if (stage != 4) {
        expect(ctx.wp.entityStorage.get(entity, "errorElsewhereIndicator", stage))
          .comment(`errorElsewhereIndicator at stage ${stage}`)
          .toBeAny()
      }
    }

    blocker.destroy()
    ctx.useTool("on_player_selected_area", Prototypes.CleanupTool, [ctx.wp.getWorldOrPreviewEntity(entity, 4)!])
    expect(ctx.wp.hasErrorAt(entity, 4)).toBe(false)

    for (const stage of $range(2, 6)) {
      expect(ctx.wp.entityStorage.get(entity, "errorElsewhereIndicator", stage))
        .comment(`errorElsewhereIndicator at stage ${stage} should be gone`)
        .toBeNil()
    }
    ctx.assertEntityCorrect(entity, false)
  })
})

test.each(["normal", "legendary"])("removing a recipe keeps a %s recipe in a later stage", (quality) => {
  const entity = ctx.buildEntity(1, { name: "assembling-machine-2" })
  const setRecipe = (stage: StageNumber, recipe: string | nil) => {
    const worldEntity = ctx.wp.getWorldEntity(entity, stage)!
    worldEntity.set_recipe(recipe, quality)
    luaEntityPossiblyUpdated(worldEntity, nil)
  }
  setRecipe(2, "copper-cable")
  setRecipe(1, "iron-stick")
  setRecipe(1, nil)

  expect(entity.getValueAtStage(1)).toEqual({ name: "assembling-machine-2" })
  expect(entity.getValueAtStage(2)).toEqual({
    name: "assembling-machine-2",
    recipe: "copper-cable",
    recipe_quality: quality,
  })
  ctx.assertEntityCorrect(entity, false)
})

test("generating a chunk updates the world once for all previews in it", () => {
  const entities = [pos, pos.plus(Pos(2, 0))].map((position) => ctx.buildEntity(3, { name: "iron-chest", position }))
  const numUpdates = countWorldUpdates(() =>
    Events.raiseFakeEventNamed("on_chunk_generated", {
      surface: ctx.surfaces[0],
      position: { x: 0, y: 0 },
      area: { left_top: { x: 0, y: 0 }, right_bottom: { x: 32, y: 32 } },
    }),
  )
  expect(numUpdates).toBe(1)
  for (const entity of entities) ctx.assertEntityCorrect(entity, false)
})
