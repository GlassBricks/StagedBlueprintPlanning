// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { InserterBlueprintEntity, LuaWireConnector } from "factorio:runtime"
import expect, { mock } from "tstl-expect"
import { submitProjectBlueprintBookTask } from "../../blueprints/blueprint-creation"
import { Prototypes } from "../../constants"
import { isPreviewEntity } from "../../entity/prototype-info"
import { assert, Events } from "../../lib"
import { Pos } from "../../lib/geometry"
import { getCurrentTask, isTaskRunning, runEntireCurrentTask } from "../../lib/task"
import { StageMoveResult } from "../../project/content/ContentMutator"
import { ProjectEntity, StageNumber } from "../../project/content/ProjectEntity"
import { luaEntityPossiblyUpdated } from "../../project/event-handlers"
import { createProject } from "../../project/Project"
import { getProjectServices } from "../../project/project-services"
import { rebuildAllStages, rebuildStage, resyncWithWorld } from "../../project/stage-operations"
import { NormalSurfaceSettings, syncMapGenSettings } from "../../project/world/surfaces"
import { applyDiffViaWorld, setupEntityIntegrationTest } from "./integration-test-util"
import direction = defines.direction

const ctx = setupEntityIntegrationTest()
const pos = Pos(10.5, 10.5)

test.each([
  "straight-rail",
  "half-diagonal-rail",
  "curved-rail-a",
  "curved-rail-b",
  "legacy-curved-rail",
  "legacy-straight-rail",
])("can create %s with correct previews", (name) => {
  const pos = Pos(10.5, 10.5)
  const entity = ctx.buildEntity(3, { name, position: pos })
  const worldEntity = ctx.wp.getWorldEntity(entity, 3)!
  expect(entity.position).toEqual(worldEntity.position)
  ctx.assertEntityCorrect(entity, false)
})

test("rebuildStage", () => {
  const entityPresent = ctx.buildEntity(2, { name: "inserter", position: pos.add(1, 0), direction: direction.west })
  const entityPreview = ctx.buildEntity(3, { name: "inserter", position: pos.add(2, 0), direction: direction.west })
  const entityPastLastStage = ctx.buildEntity(1, {
    name: "inserter",
    position: pos.add(3, 0),
    direction: direction.west,
  })
  expect(getProjectServices(ctx.project).mutator.setEntityLastStage(entityPastLastStage, 1)[0]).toEqual(
    StageMoveResult.Updated,
  )
  getProjectServices(ctx.project).mutator.applyEntityUpgrade(entityPresent, 4, { name: "bulk-inserter" })
  ctx.assertEntityCorrect(entityPresent, false)

  for (const stage of $range(1, 6)) {
    rebuildStage(ctx.project.getStage(stage)!)

    ctx.assertEntityCorrect(entityPresent, false)
    ctx.assertEntityCorrect(entityPreview, false)
    ctx.assertEntityCorrect(entityPastLastStage, false)
  }
})

test("merging stage 1 keeps an entity that is only in stage 1", () => {
  const entity = ctx.buildEntity(1)
  getProjectServices(ctx.project).mutator.setEntityLastStage(entity, 1)
  ctx.project.mergeStage(1)
  expect(entity.lastStage).toBe(1)
  ctx.assertEntityCorrect(entity, false)
})

test("refreshing one stage does not change later stages", () => {
  const entity = ctx.buildEntity(1)
  getProjectServices(ctx.project).mutator.setEntityLastStage(entity, 4)
  const laterEntity = ctx.wp.getWorldEntity(entity, 3)!
  laterEntity.inserter_stack_size_override = 3
  getProjectServices(ctx.project).mutator.markDirty(entity, 2)
  expect(laterEntity.inserter_stack_size_override).toBe(3)
})

test("can update an infinity accumulator", () => {
  const entity = ctx.buildEntity(1, { name: "ee-infinity-accumulator-primary-input", position: pos })
  expect(ctx.wp.getWorldOrPreviewEntity(entity, 2)?.name).toEqual("ee-infinity-accumulator-primary-input")

  const oldLuaEntity = ctx.wp.getWorldEntity(entity, 1)!
  const newLuaEntity = ctx.createEntity(1, {
    name: "ee-infinity-accumulator-primary-output",
    position: pos,
  })
  oldLuaEntity.destroy()
  luaEntityPossiblyUpdated(newLuaEntity, nil)

  expect(entity).toMatchTable({
    firstValue: { name: "ee-infinity-accumulator-primary-output" },
  })
  expect(ctx.wp.getWorldOrPreviewEntity(entity, 1)?.name).toEqual("ee-infinity-accumulator-primary-output")
  expect(ctx.wp.getWorldOrPreviewEntity(entity, 2)?.name).toEqual("ee-infinity-accumulator-primary-output")
})

describe("map gen settings", () => {
  after_each(() => {
    ctx.surfaces.forEach((s) => {
      s.generate_with_lab_tiles = true
      s.clear()
    })
  })
  test("rebuild stage after sync map gen settings", () => {
    const entity = ctx.buildEntity(1, { name: "inserter", position: pos, direction: direction.west })
    assert(ctx.project.settings.surfaceSettings.type == "normal")
    ctx.project.settings.surfaceSettings = { ...ctx.project.settings.surfaceSettings, planet: "vulcanus" }
    ctx.assertEntityCorrect(entity, false)
    ctx.surfaces[0].generate_with_lab_tiles = false
    ctx.player.teleport(pos, ctx.surfaces[0])
    syncMapGenSettings(ctx.project.getStage(1)!)
    after_ticks(60, () => {
      expect((ctx.project.settings.surfaceSettings as NormalSurfaceSettings).planet).toBe("vulcanus")
      ctx.assertEntityCorrect(entity, false)
    })
  })
  test("adding a new stage gets map settings from project", () => {
    ctx.surfaces[2].map_gen_settings = {
      ...ctx.surfaces[2].map_gen_settings,
      seed: 42,
    }
    ctx.surfaces[2].generate_with_lab_tiles = false
    syncMapGenSettings(ctx.project.getStage(3)!)
    ctx.project.insertStage(4)
    expect(ctx.project.surfaces.getSurface(4)).toMatchTable({
      map_gen_settings: { seed: 42 },
      generate_with_lab_tiles: false,
    })
  })
})

describe("stage deletion", () => {
  function createBaseEntities() {
    const entityAtStage = ctx.buildEntity(3, {
      name: "inserter",
      position: pos.add(1, 0),
    })

    const entityAfterStage = ctx.buildEntity(4, {
      name: "inserter",
      position: pos.add(2, 0),
    })

    const entityWithLastStage = ctx.buildEntity(1, {
      name: "inserter",
      position: pos.add(3, 0),
    })
    getProjectServices(ctx.project).mutator.setEntityLastStage(entityWithLastStage, 3)

    return { entityAtStage, entityAfterStage, entityWithLastStage }
  }

  function createTestEntitiesForMerge() {
    const entityBeforeWithDiff = ctx.buildEntity<InserterBlueprintEntity>(2, {
      name: "inserter",
      position: pos.add(0, 0),
    })
    getProjectServices(ctx.project).mutator.setEntityProp(entityBeforeWithDiff, 3, "override_stack_size", 3)

    return { entityBeforeWithDiff, ...createBaseEntities() }
  }

  function createTestEntitiesForDiscard() {
    const entityBeforeWithDiff = ctx.buildEntity<InserterBlueprintEntity>(2, {
      name: "inserter",
      position: pos.add(0, 0),
    })
    getProjectServices(ctx.project).mutator.setEntityProp(entityBeforeWithDiff, 3, "override_stack_size", 3)
    getProjectServices(ctx.project).mutator.setEntityProp(entityBeforeWithDiff, 4, "override_stack_size", 4)

    return { entityBeforeWithDiff, ...createBaseEntities() }
  }

  function assertAllInsertersInProject() {
    for (const stage of $range(1, ctx.project.settings.stageCount())) {
      const entitiesOnSurface = ctx.surfaces[stage - 1].find_entities_filtered({ type: "inserter" })
      for (const worldEntity of entitiesOnSurface) {
        if (isPreviewEntity(worldEntity)) continue
        const projectEntity = ctx.project.content.findCompatibleWithLuaEntity(worldEntity, nil, stage)
        expect(projectEntity)
          .comment(
            `Entity ${worldEntity.name} at ${worldEntity.position.x},${worldEntity.position.y} on stage ${stage}`,
          )
          .not.toBeNil()
      }
    }
  }

  test("merge stage 3 and verify entity updates", () => {
    const { entityBeforeWithDiff, entityAtStage, entityAfterStage, entityWithLastStage } = createTestEntitiesForMerge()

    ctx.project.mergeStage(3)

    expect(entityBeforeWithDiff.getValueAtStage(2)).toEqual({
      name: "inserter",
      override_stack_size: 3,
    })
    expect(entityBeforeWithDiff.hasStageDiff()).toBe(false)

    expect(entityAtStage.firstStage).toBe(2)
    expect(ctx.project.content.hasEntity(entityAtStage)).toBe(true)

    expect(entityAfterStage.firstStage).toBe(3)
    expect(ctx.project.content.hasEntity(entityAfterStage)).toBe(true)

    expect(entityWithLastStage.lastStage).toBe(2)

    ctx.assertEntityCorrect(entityBeforeWithDiff, false)
    ctx.assertEntityCorrect(entityAtStage, false)
    ctx.assertEntityCorrect(entityAfterStage, false)
    ctx.assertEntityCorrect(entityWithLastStage, false)

    assertAllInsertersInProject()
  })

  test("discard stage 3 and verify entity updates", () => {
    const { entityBeforeWithDiff, entityAtStage, entityAfterStage, entityWithLastStage } =
      createTestEntitiesForDiscard()

    ctx.project.discardStage(3)

    expect(entityBeforeWithDiff.getValueAtStage(2)).toEqual({
      name: "inserter",
      override_stack_size: 1,
    })
    expect(entityBeforeWithDiff.getValueAtStage(3)).toEqual({
      name: "inserter",
      override_stack_size: 4,
    })
    expect(entityBeforeWithDiff.stageDiffs).toEqual({
      3: { override_stack_size: 4 },
    })

    expect(ctx.project.content.hasEntity(entityAtStage)).toBe(false)
    expect(ctx.wp.getWorldEntity(entityAtStage, 1)).toBeNil()
    expect(ctx.wp.getWorldEntity(entityAtStage, 2)).toBeNil()

    expect(entityAfterStage.firstStage).toBe(3)
    expect(ctx.project.content.hasEntity(entityAfterStage)).toBe(true)

    expect(entityWithLastStage.lastStage).toBe(2)

    ctx.assertEntityCorrect(entityBeforeWithDiff, false)
    ctx.assertEntityCorrect(entityAfterStage, false)
    ctx.assertEntityCorrect(entityWithLastStage, false)

    assertAllInsertersInProject()
  })
})

test("discarding the first stage of an underground updates its pair, which has a last stage", () => {
  const middle = ctx.buildEntity(3, { name: "underground-belt", type: "output", position: pos.add(1, 0) })
  const left = ctx.buildEntity(1, { name: "underground-belt", type: "input", position: pos })
  getProjectServices(ctx.project).mutator.setEntityLastStage(left, 6)
  expect(ctx.wp.getWorldEntity(left, 4)!.underground_belt_neighbour).toEqual(ctx.wp.getWorldEntity(middle, 4))

  ctx.project.discardStage(3)
  expect(ctx.project.content.hasEntity(middle)).toBe(false)
  expect(left.lastStage).toBe(5)
  ctx.assertEntityNotPresent(middle)
  ctx.assertEntityCorrect(left, false)
})

test("discarding a stage that has a pole, a changed entity and a changed tile", () => {
  const polePosition = pos.add(0, 5)
  const buildPole = (x: number) =>
    ctx.buildEntity(1, { name: "medium-electric-pole", position: polePosition.add(x, 0) })
  const [left, middle, right] = [buildPole(0), buildPole(4), buildPole(8)]
  const { mutator } = getProjectServices(ctx.project)
  mutator.setEntityFirstStage(middle, 3)
  for (const connection of left.wireConnections?.get(right) ?? new LuaSet()) mutator.removeWireConnection(connection)
  expect(left.wireConnections?.get(right)).toBeNil()
  expect(left.wireConnections?.get(middle)).toBeAny()
  expect(right.wireConnections?.get(middle)).toBeAny()

  const inserter = ctx.buildEntity(1, { name: "inserter", position: pos, direction: direction.west })
  applyDiffViaWorld(ctx.wp, inserter, 3, (entity) => (entity.inserter_stack_size_override = 2))
  const tilePosition = { x: 2, y: 3 }
  getProjectServices(ctx.project).mutator.setTileAtStage(tilePosition, 1, "concrete")
  getProjectServices(ctx.project).mutator.setTileAtStage(tilePosition, 3, "stone-path")

  ctx.project.discardStage(3)

  expect(ctx.project.content.hasEntity(middle)).toBe(false)
  ctx.assertEntityNotPresent(middle)
  expect(left.wireConnections?.get(right)).toBeAny()
  expect(inserter.hasStageDiff()).toBe(false)
  for (const entity of [left, right, inserter]) ctx.assertEntityCorrect(entity, false)
  for (const stage of ctx.project.getAllStages()) {
    expect(stage.getSurface().get_tile(tilePosition.x, tilePosition.y).name).toBe("concrete")
  }
})

test("discarding a stage keeps a tile that an entity blocks in a later stage, in the project too", () => {
  const position = { x: 2, y: 3 }
  const { mutator } = getProjectServices(ctx.project)
  mutator.setTileAtStage(position, 1, "water")
  mutator.setTileAtStage(position, 3, "stone-path")
  ctx.buildEntity(5, { name: "iron-chest", position: { x: 2.5, y: 3.5 } })

  ctx.project.discardStage(3)

  const tile = ctx.project.content.tiles.get(2, 3)!
  const names = ctx.project.getAllStages().map((stage) => stage.getSurface().get_tile(2, 3).name)
  expect(names).toEqual(["water", "water", "water", "stone-path", "stone-path"])
  expect([1, 2, 3, 4, 5].map((stage) => tile.getTileAtStage(stage))).toEqual(names)
})

test("discarding the last stage, with a tile changed in it", () => {
  const { mutator } = getProjectServices(ctx.project)
  mutator.setTileAtStage({ x: 2, y: 3 }, 1, "concrete")
  mutator.setTileAtStage({ x: 2, y: 3 }, 6, "stone-path")
  ctx.project.discardStage(6)
  expect(ctx.project.getStage(5)!.getSurface().get_tile(2, 3).name).toBe("concrete")
  expect(ctx.project.content.tiles.get(2, 3)!.values).toEqual({ 1: "concrete" })
})

describe("stage insertion", () => {
  function assertAllInsertersInProject() {
    for (const stage of $range(1, ctx.project.settings.stageCount())) {
      const entitiesOnSurface = ctx.surfaces[stage - 1].find_entities_filtered({ type: "inserter" })
      for (const worldEntity of entitiesOnSurface) {
        if (isPreviewEntity(worldEntity)) continue
        const projectEntity = ctx.project.content.findCompatibleWithLuaEntity(worldEntity, nil, stage)
        expect(projectEntity)
          .comment(
            `Entity ${worldEntity.name} at ${worldEntity.position.x},${worldEntity.position.y} on stage ${stage}`,
          )
          .not.toBeNil()
      }
    }
  }

  function setLastStageViaDeconstructTool(
    entity: import("../../project/content/ProjectEntity").ProjectEntity,
    atStage: import("../../project/content/ProjectEntity").StageNumber,
  ) {
    Events.raiseFakeEventNamed("on_player_selected_area", {
      player_index: ctx.player.index,
      item: Prototypes.StageDeconstructTool,
      entities: [ctx.wp.getWorldEntity(entity, atStage)!],
      tiles: [],
      surface: ctx.surfaces[atStage - 1],
      area: { left_top: pos, right_bottom: pos },
    })
  }

  test("insert stage in the middle", () => {
    const entityWithDiff = ctx.buildEntity(2, { position: pos })
    applyDiffViaWorld(ctx.wp, entityWithDiff, 4, (e) => {
      e.inserter_stack_size_override = 2
    })

    const entityAtStage3 = ctx.buildEntity(3, { position: pos.add(1, 0) })

    const entityWithLastStage = ctx.buildEntity(1, { position: pos.add(2, 0) })
    setLastStageViaDeconstructTool(entityWithLastStage, 4)
    expect(entityWithLastStage.lastStage).toBe(3)

    ctx.project.insertStage(3)
    ctx.surfaces = ctx.project.getAllStages().map((stage) => stage.getSurface())

    expect(entityWithDiff.firstStage).toBe(2)
    expect(entityWithDiff.hasStageDiff(5)).toBe(true)
    expect(entityWithDiff.getStageDiff(5)).toEqual({ override_stack_size: 2 })

    expect(entityAtStage3.firstStage).toBe(4)

    expect(entityWithLastStage.lastStage).toBe(4)

    ctx.assertEntityCorrect(entityWithDiff, false)
    ctx.assertEntityCorrect(entityAtStage3, false)
    ctx.assertEntityCorrect(entityWithLastStage, false)
    assertAllInsertersInProject()
  })

  test("insert stage at beginning", () => {
    const entity = ctx.buildEntity(1, { position: pos })

    ctx.project.insertStage(1)
    ctx.surfaces = ctx.project.getAllStages().map((stage) => stage.getSurface())

    expect(entity.firstStage).toBe(2)
    const preview = ctx.wp.getWorldOrPreviewEntity(entity, 1)
    expect(preview).toBeAny()
    expect(isPreviewEntity(preview!)).toBe(true)
    ctx.assertEntityCorrect(entity, false)
  })

  test("insert stage at end", () => {
    const entity = ctx.buildEntity(1, { position: pos })
    setLastStageViaDeconstructTool(entity, 6)
    expect(entity.lastStage).toBe(5)

    ctx.project.insertStage(ctx.project.settings.stageCount() + 1)
    ctx.surfaces = ctx.project.getAllStages().map((stage) => stage.getSurface())

    expect(entity.lastStage).toBe(5)
    ctx.assertEntityCorrect(entity, false)
  })
})

describe("resyncWithWorld", () => {
  test("discovers new entities and reads updates from world", () => {
    const entity1 = ctx.buildEntity(1, { position: Pos(5.5, 5.5) })
    ctx.assertEntityCorrect(entity1, false)

    const entity2Pos = Pos(7.5, 7.5)
    const unregisteredEntity = ctx.surfaces[0].create_entity({
      name: "inserter",
      position: entity2Pos,
      direction: defines.direction.north,
      force: "player",
    })!
    unregisteredEntity.inserter_stack_size_override = 1

    ctx.wp.getWorldEntity(entity1, 3)!.inserter_stack_size_override = 3
    unregisteredEntity.clone({ position: entity2Pos, surface: ctx.surfaces[2] })!.inserter_stack_size_override = 5

    resyncWithWorld(ctx.project)
    runEntireCurrentTask()

    expect(entity1.stageDiffs).toMatchTable({ 3: { override_stack_size: 3 } })

    const entity2 = ctx.project.content.findCompatibleEntity("inserter", entity2Pos, nil, 1)
    expect(entity2).toBeAny()
    expect(entity2!.firstStage).toBe(1)
    expect(entity2!.stageDiffs).toMatchTable({ 3: { override_stack_size: 5 } })

    ctx.assertEntityCorrect(entity1, false)
    ctx.assertEntityCorrect(entity2!, false)
  })

  test("adding an entity does not overwrite a different value in a later stage before it is read", () => {
    const position = Pos(5.5, 5.5)
    const stackSizes = [1, 2, 3]
    for (const [i, stackSize] of ipairs(stackSizes)) {
      const luaEntity = ctx.surfaces[i - 1].create_entity({ name: "inserter", position, force: "player" })!
      luaEntity.inserter_stack_size_override = stackSize
    }

    resyncWithWorld(ctx.project)
    runEntireCurrentTask()

    const entity = ctx.project.content.findCompatibleEntity("inserter", position, nil, 1)!
    expect(entity.stageDiffs).toEqual({ 2: { override_stack_size: 2 }, 3: { override_stack_size: 3 } })
    for (const stage of $range(1, 6)) {
      expect(ctx.wp.getWorldEntity(entity, stage)!.inserter_stack_size_override).toBe(math.min(stage, 3))
    }
    ctx.assertEntityCorrect(entity, false)
  })

  test("a new pole keeps its wire to an existing entity that also changed", () => {
    const { circuit_red } = defines.wire_connector_id
    const chest = ctx.buildEntity(1, { name: "iron-chest", position: Pos(5.5, 5.5) })
    const worldChest = ctx.wp.getWorldEntity(chest, 1)!
    worldChest.get_inventory(defines.inventory.chest)!.set_bar(5)
    const position = Pos(7.5, 5.5)
    const worldPole = ctx.surfaces[0].create_entity({ name: "small-electric-pole", position, force: "player" })!
    worldPole.get_wire_connector(circuit_red, true).connect_to(worldChest.get_wire_connector(circuit_red, true), false)

    resyncWithWorld(ctx.project)
    runEntireCurrentTask()

    const pole = ctx.project.content.findCompatibleEntity("small-electric-pole", position, nil, 1)!
    expect(chest.firstValue).toMatchTable({ bar: 4 })
    expect(chest.wireConnections?.get(pole)).toBeAny()
    for (const stage of $range(1, 6)) {
      const [connection] = ctx.wp.getWorldEntity(pole, stage)!.get_wire_connector(circuit_red, true).connections
      expect(connection?.target.owner).toEqual(ctx.wp.getWorldEntity(chest, stage))
    }
    ctx.assertEntityCorrect(pole, false)
  })

  describe("wires between entities that are already in the project", () => {
    const { circuit_red } = defines.wire_connector_id
    let pole1: ProjectEntity
    let pole2: ProjectEntity
    before_each(() => {
      pole1 = ctx.buildEntity(1, { name: "medium-electric-pole", position: Pos(5.5, 5.5) })
      pole2 = ctx.buildEntity(1, { name: "medium-electric-pole", position: Pos(7.5, 5.5) })
    })
    const wire = () => ({ fromEntity: pole1, toEntity: pole2, fromId: circuit_red, toId: circuit_red })
    function getWorldWire(stage: StageNumber): [LuaWireConnector, LuaWireConnector] {
      return [
        ctx.wp.getWorldEntity(pole1, stage)!.get_wire_connector(circuit_red, true),
        ctx.wp.getWorldEntity(pole2, stage)!.get_wire_connector(circuit_red, true),
      ]
    }
    function resync(): void {
      resyncWithWorld(ctx.project)
      runEntireCurrentTask()
    }
    function hasRedWire(): boolean {
      const connections = pole1.wireConnections?.get(pole2)
      return connections != nil && Object.keys(connections).some(({ fromId }) => fromId == circuit_red)
    }

    test("keeps, and restores, a wire that is missing in one stage", () => {
      getProjectServices(ctx.project).mutator.addWireConnection(wire())
      const [from, to] = getWorldWire(2)
      expect(from.disconnect_from(to)).toBe(true)
      resync()
      expect(hasRedWire()).toBe(true)
      for (const entity of [pole1, pole2]) ctx.assertEntityCorrect(entity, false)
    })

    test("removes a wire that is in no stage", () => {
      getProjectServices(ctx.project).mutator.addWireConnection(wire())
      for (const stage of $range(1, 6)) {
        const [from, to] = getWorldWire(stage)
        expect(from.disconnect_from(to)).toBe(true)
      }
      resync()
      expect(hasRedWire()).toBe(false)
      for (const entity of [pole1, pole2]) ctx.assertEntityCorrect(entity, false)
    })

    test("adds a wire that is in one stage", () => {
      const [from, to] = getWorldWire(3)
      expect(from.connect_to(to)).toBe(true)
      resync()
      expect(hasRedWire()).toBe(true)
      for (const entity of [pole1, pole2]) ctx.assertEntityCorrect(entity, false)
    })

    test("keeps a wire if its ends are never in the world together", () => {
      getProjectServices(ctx.project).mutator.addWireConnection(wire())
      getProjectServices(ctx.project).mutator.setEntityFirstStage(pole2, 4)
      for (const stage of $range(4, 6)) ctx.wp.getWorldEntity(pole2, stage)!.destroy()
      resync()
      expect(hasRedWire()).toBe(true)
      for (const entity of [pole1, pole2]) ctx.assertEntityCorrect(entity, false)
    })
  })

  test("another project updates normally while it runs", () => {
    const other = createProject("other", 2)
    const position = Pos(5.5, 5.5)
    resyncWithWorld(ctx.project)
    getCurrentTask()!.step()

    other.getStage(1)!.getSurface().create_entity({ name: "inserter", position, force: "player", raise_built: true })
    const entity = other.content.findCompatibleEntity("inserter", position, nil, 1)!
    expect(other.getWorldEntities().getWorldEntity(entity, 2)).toBeAny()

    runEntireCurrentTask()
    other.delete()
  })
})

describe("while a task runs", () => {
  function expectNoErrors(): void {
    // Errors in a task are caught and logged.
    const log = mock.on(globalThis, "log", true)
    after_ticks(30, () => {
      expect(isTaskRunning()).toBe(false)
      expect(log).not.toHaveBeenCalled()
    })
  }

  const tasks: Record<string, () => void> = {
    "resync with world": () => resyncWithWorld(ctx.project),
    "rebuild all stages": () => rebuildAllStages(ctx.project),
  }
  const cases = Object.keys(tasks).flatMap((name) => [1, 3, 6].map((stage) => [name, stage] as const))

  test.each(cases)("%s, deleting stage %d", (name, deletedStage) => {
    const entity = ctx.buildEntity(1, { position: Pos(5.5, 5.5) })
    expectNoErrors()
    tasks[name]()
    after_ticks(1, () => ctx.project.getStage(deletedStage)!.deleteByMerging())
    after_ticks(30, () => ctx.assertEntityCorrect(entity, false))
  })

  function startBlueprintBook(): void {
    ctx.buildEntity(1, { position: Pos(5.5, 5.5) })
    ctx.player.cursor_stack!.set_stack("blueprint-book")
    expectNoErrors()
    submitProjectBlueprintBookTask(ctx.project, ctx.player)
  }

  function countFinishedBlueprints(): number {
    const inventory = ctx.player.cursor_stack!.get_inventory(defines.inventory.item_main)!
    let count = 0
    for (const i of $range(1, inventory.length)) {
      const stack = inventory[i - 1]
      if (stack.valid_for_read && stack.is_blueprint_setup()) count++
    }
    return count
  }

  const stageChanges: Record<string, () => void> = {
    "merging the first stage": () => ctx.project.mergeStage(1),
    "discarding a middle stage": () => ctx.project.discardStage(3),
    "merging the last stage": () => ctx.project.mergeStage(6),
    "inserting a stage": () => void ctx.project.insertStage(3),
    "deleting the project": () => ctx.project.delete(),
  }
  test.each(Object.keys(stageChanges))("%s cancels a blueprint book", (name) => {
    startBlueprintBook()
    after_ticks(3, () => {
      expect(isTaskRunning()).toBe(true)
      const finishedBefore = countFinishedBlueprints()
      stageChanges[name]()
      after_ticks(1, () => {
        expect(isTaskRunning()).toBe(false)
        expect(countFinishedBlueprints()).toBe(finishedBefore)
      })
    })
  })
})
