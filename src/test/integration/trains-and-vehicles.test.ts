// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BlueprintEntity, CarBlueprintEntity, LuaEntity, LuaTrain } from "factorio:runtime"
import expect from "tstl-expect"
import { Prototypes } from "../../constants"
import { MovableEntity } from "../../entity/Entity"
import { isPreviewEntity } from "../../entity/prototype-info"
import { assert } from "../../lib"
import { Pos } from "../../lib/geometry"
import { MovableProjectEntity, ProjectEntity } from "../../project/content/ProjectEntity"
import { luaEntityPossiblyUpdated } from "../../project/event-handlers"
import { getProjectServices } from "../../project/project-services"
import { rebuildAllStages, rebuildStage } from "../../project/stage-operations"
import { createRollingStock, createRollingStocks, doCreateRollingStocks } from "../entity/createRollingStock"
import { pressUndo } from "../undo-util"
import { raiseBuilt, setupEntityIntegrationTest } from "./integration-test-util"

const ctx = setupEntityIntegrationTest()
const pos = Pos(10.5, 10.5)

describe("train entities", () => {
  function assertTrainEntityCorrect(entity: MovableProjectEntity, expectedHasError: number | false) {
    expect(entity.lastStage).toBe(entity.firstStage)
    ctx.assertEntityCorrect(entity, expectedHasError)
  }

  test("creates train entity", () => {
    const train = createRollingStock(ctx.surfaces[3 - 1])
    const entity = raiseBuilt(train)
    expect(entity).toBeAny()
    assertTrainEntityCorrect(entity, false)
  })
  test("shows error for train entity", () => {
    const train = createRollingStock(ctx.surfaces[3 - 1])
    const entity = raiseBuilt(train)
    train.destroy()
    ctx.surfaces[3 - 1].find_entities().forEach((e) => e.destroy())

    getProjectServices(ctx.project).mutator.markDirty(entity)
    assertTrainEntityCorrect(entity, 3)
  })
  test("inserting a stage keeps train in same stage", () => {
    const train = createRollingStock(ctx.surfaces[3 - 1])
    const entity = raiseBuilt(train)
    expect(entity).toBeAny()
    expect(entity.lastStage).toBe(3)
    ctx.project.insertStage(4)
    expect(entity.firstStage).toBe(3)
    expect(entity.lastStage).toBe(3)
    assertTrainEntityCorrect(entity, false)
  })
  test("moving a train also sets its last stage", () => {
    const train = createRollingStock(ctx.surfaces[3 - 1])
    const entity = raiseBuilt(train)
    getProjectServices(ctx.project).mutator.setEntityFirstStage(entity, 2)
    expect(entity.firstStage).toBe(2)
    expect(entity.lastStage).toBe(2)
    assertTrainEntityCorrect(entity, 2)
  })
  // 2.1 newly allows upgrading rolling stock quality via the upgrade planner. order_upgrade only
  // raises on_marked_for_upgrade outside the editor controller (in editor it instantly replaces the
  // entity), so switch to god mode for a faithful repro.
  test("upgrades a cargo wagon (quality) via upgrade planner", () => {
    const prevController = ctx.player.controller_type
    ctx.player.set_controller({ type: defines.controllers.god })
    after_test(() => ctx.player.set_controller({ type: prevController }))

    const wagon = createRollingStock(ctx.surfaces[3 - 1], "cargo-wagon")
    const entity = raiseBuilt(wagon)
    expect(entity).toBeAny()

    const worldEntity = ctx.wp.getWorldEntity(entity, 3)!
    worldEntity.order_upgrade({
      force: worldEntity.force,
      target: { name: "cargo-wagon", quality: "uncommon" },
      player: ctx.player,
    })

    expect(entity.firstValue.quality).toBe("uncommon")
    expect(ctx.wp.getWorldEntity(entity, 3)!.quality.name).toBe("uncommon")
    assertTrainEntityCorrect(entity, false)
  })

  test("resetVehicleLocation() moves all carriages of a train back", () => {
    const carriages = createRollingStocks(ctx.surfaces[2], "locomotive", "cargo-wagon")
    const entities = carriages.map((carriage) => raiseBuilt<MovableEntity>(carriage))
    const originalPositions = carriages.map((carriage) => carriage.position)

    const train = carriages[0].train!
    train.manual_mode = true
    train.speed = 0.2
    after_ticks(20, () => {
      expect(carriages[0].position).not.toEqual(originalPositions[0])
      // Less than a carriage length, so that each is in the way of another.
      expect(math.abs(carriages[0].position.x - originalPositions[0].x)).toBeLessThan(6)

      ctx.project.getPlayerEdits().resetVehicleLocation(entities[1])

      const newCarriages = entities.map((entity) => ctx.wp.getWorldEntity(entity, 3)!)
      expect(newCarriages.map((carriage) => carriage.position)).toEqual(originalPositions)
      expect(newCarriages[0].train!.carriages).toHaveLength(2)
      expect(carriages.map((carriage) => carriage.valid)).toEqual([false, false])
      for (const entity of entities) assertTrainEntityCorrect(entity, false)
    })
  })

  describe.each([3, 4])("a train of %d carriages stays coupled", (length) => {
    const types = ["locomotive", "cargo-wagon", "cargo-wagon", "cargo-wagon"].slice(0, length)
    let entities: MovableProjectEntity[]
    before_each(() => {
      entities = createRollingStocks(ctx.surfaces[0], ...types).map((carriage) => raiseBuilt<MovableEntity>(carriage))
    })
    function assertCoupled(): void {
      for (const entity of entities) {
        expect(ctx.wp.getWorldEntity(entity, 1)!.train!.carriages).toHaveLength(length)
        assertTrainEntityCorrect(entity, false)
      }
    }

    test("when its location is reset", () => {
      ctx.project.getPlayerEdits().resetVehicleLocation(entities[0])
      assertCoupled()
    })

    test("when the stage is rebuilt", () => {
      for (const rail of ctx.surfaces[0].find_entities_filtered({ type: "straight-rail" })) {
        raiseBuilt(rail)
      }
      rebuildStage(ctx.project.getStage(1)!)
      assertCoupled()
    })
  })

  test("setVehicleLocationHere() saves where a car is now", () => {
    const entity = ctx.buildEntity(2, { name: "car" }) as MovableProjectEntity
    const car = ctx.wp.getWorldEntity(entity, 2)!
    car.teleport(5, 0)
    const { position } = car

    ctx.project.getPlayerEdits().setVehicleLocationHere(entity)
    expect(entity.position).toEqual(position)

    car.teleport(5, 0)
    ctx.project.getPlayerEdits().resetVehicleLocation(entity)
    expect(ctx.wp.getWorldEntity(entity, 2)!.position).toEqual(position)
  })

  test("setVehicleLocationHere() saves where all carriages of a train are, and skips those not in the project", () => {
    const carriages = createRollingStocks(ctx.surfaces[2], "locomotive", "cargo-wagon", "cargo-wagon")
    const entities = [0, 1].map((i) => raiseBuilt<MovableEntity>(carriages[i]))
    const originalPosition = carriages[0].position

    const train = carriages[0].train!
    train.manual_mode = true
    train.speed = 0.2
    after_ticks(20, () => {
      train.speed = 0
      const positions = carriages.map((carriage) => carriage.position)
      expect(positions[0]).not.toEqual(originalPosition)

      ctx.project.getPlayerEdits().setVehicleLocationHere(entities[1])

      expect(entities.map((entity) => entity.position)).toEqual([positions[0], positions[1]])
      expect(ctx.project.content.countNumEntities()).toBe(2)
      expect(carriages[2].valid).toBe(true)
      for (const entity of entities) assertTrainEntityCorrect(entity, false)
    })
  })

  test("resetVehicleLocation() preserves preview entities at earlier stages", () => {
    const trainLuaEntity = createRollingStock(ctx.surfaces[3 - 1])
    const entity = raiseBuilt(trainLuaEntity)
    assertTrainEntityCorrect(entity, false)

    for (const stage of $range(1, 2)) {
      const preview = ctx.wp.getWorldOrPreviewEntity(entity, stage)
      assert(preview, `preview must exist at stage ${stage} before reset`)
      assert(isPreviewEntity(preview), `entity at stage ${stage} must be preview`)
    }

    ctx.project.getPlayerEdits().resetVehicleLocation(entity)

    for (const stage of $range(1, 2)) {
      const preview = ctx.wp.getWorldOrPreviewEntity(entity, stage)
      assert(preview, `preview must exist at stage ${stage} after reset`)
      assert(isPreviewEntity(preview), `entity at stage ${stage} must be preview after reset`)
    }
    assertTrainEntityCorrect(entity, false)
  })
})

describe("vehicles", () => {
  test("creates a vehicle", () => {
    const carEntity = ctx.buildEntity(1, { name: "car", orientation: 0.25 })
    expect(carEntity.isMovable()).toBe(true)
    expect(carEntity.lastStage).toBe(1)
    ctx.assertEntityCorrect(carEntity, false)
  })

  test("saves a vehicle with grid", () => {
    const projectEntity = ctx.buildEntity<CarBlueprintEntity>(1, { name: "tank", orientation: 0.25 })
    const worldEntity = ctx.wp.getWorldEntity(projectEntity, 1)!
    expect(worldEntity.name).toBe("tank")

    worldEntity.grid!.put({ name: "solar-panel-equipment" })

    luaEntityPossiblyUpdated(worldEntity, nil)
    checkProjectEntityCorrect(projectEntity)

    rebuildStage(ctx.project.getStage(1)!)

    checkProjectEntityCorrect(projectEntity)

    const newWorldEntity = ctx.wp.getWorldEntity(projectEntity, 1)!
    luaEntityPossiblyUpdated(newWorldEntity, nil)
    checkProjectEntityCorrect(projectEntity)

    function checkProjectEntityCorrect(projectEntity: ProjectEntity<CarBlueprintEntity>) {
      expect(projectEntity.getUnstagedValue(1)).toBeNil()
      expect(projectEntity.getValueAtStage(1)?.grid).toEqual([
        {
          equipment: { name: "solar-panel-equipment" },
          position: { x: 0, y: 0 },
        },
      ])
      expect(projectEntity.getValueAtStage(1)?.items).toBeNil()
      ctx.assertEntityCorrect(projectEntity, false)
    }
  })
})

describe("movable entities are not teleported on update", () => {
  test("vehicle keeps moved position after refresh", () => {
    const carEntity = ctx.buildEntity(1, { name: "car", orientation: 0.25 })
    const worldEntity = ctx.wp.getWorldEntity(carEntity, 1)!
    expect(worldEntity).toBeAny()

    const originalPos = worldEntity.position
    worldEntity.teleport([originalPos.x + 5, originalPos.y + 5])
    const movedPos = worldEntity.position

    getProjectServices(ctx.project).mutator.markDirty(carEntity)

    const afterRefresh = ctx.wp.getWorldEntity(carEntity, 1)!
    expect(afterRefresh).toBeAny()
    expect(afterRefresh.position.x).toBe(movedPos.x)
    expect(afterRefresh.position.y).toBe(movedPos.y)
  })

  test("train keeps moved position after refresh", () => {
    const trainLuaEntity = createRollingStock(ctx.surfaces[3 - 1])
    const entity = raiseBuilt(trainLuaEntity)
    expect(entity).toBeAny()

    const worldEntity = ctx.wp.getWorldEntity(entity, 3)!
    expect(worldEntity).toBeAny()
    const originalPos = worldEntity.position

    getProjectServices(ctx.project).mutator.markDirty(entity)

    const afterRefresh = ctx.wp.getWorldEntity(entity, 3)!
    expect(afterRefresh).toBeAny()
    expect(afterRefresh.position.x).toBe(originalPos.x)
    expect(afterRefresh.position.y).toBe(originalPos.y)
  })
})

test("deleting train by removing rail under it", () => {
  const trainEntity = createRollingStock(ctx.surfaces[0], nil, true)
  let train: ProjectEntity | nil
  for (const entity of ctx.project.content.allEntities()) {
    if (entity.firstValue.name == "locomotive") {
      train = entity
      break
    }
  }
  assert(train)
  assert(trainEntity.destroy({ raise_destroy: false }))
  expect(trainEntity.valid).toBe(false)
  after_ticks(1, () => {
    expect(ctx.project.content.hasEntity(train)).toBe(false)
  })
})

test("rebuilding stage does not delete train", () => {
  const trainEntity = createRollingStock(ctx.surfaces[0], nil, true)
  let train: ProjectEntity | nil
  for (const entity of ctx.project.content.allEntities()) {
    if (entity.firstValue.name == "locomotive") {
      train = entity
      break
    }
  }
  assert(train)
  rebuildStage(ctx.project.getStage(1)!)
  expect(trainEntity.valid).toBe(false)
  expect(ctx.project.content.hasEntity(train)).toBe(true)
  const newTrain = ctx.surfaces[0].find_entities_filtered({ name: "locomotive" })[0]
  expect(newTrain).toBeAny()
})

describe("deleting rails under a train", () => {
  const surface = () => ctx.surfaces[0]

  function buildTrain(length: number): ProjectEntity[] {
    const types = ["locomotive", "cargo-wagon", "cargo-wagon"].slice(0, length)
    doCreateRollingStocks(surface(), true, ...types)
    return ctx.project.content.allEntities().filter((entity) => entity.isMovable())
  }
  function getRails(): ProjectEntity[] {
    return ctx.project.content.allEntities().filter((entity) => !entity.isMovable())
  }
  function forceDelete(entities: ProjectEntity[]): void {
    ctx.useTool(
      "on_player_selected_area",
      Prototypes.ForceDeleteTool,
      entities.map((entity) => ctx.wp.getWorldEntity(entity, 1)!),
    )
  }
  function useCleanupTool(entity: ProjectEntity): void {
    ctx.useTool("on_player_selected_area", Prototypes.CleanupTool, [ctx.wp.getWorldOrPreviewEntity(entity, 1)!])
  }

  test.each(["rails", "train"] as const)("together with the train, %s first", (first) => {
    const train = buildTrain(3)
    const rails = getRails()
    forceDelete(first == "rails" ? [...rails, ...train] : [...train, ...rails])
    expect(ctx.project.content.countNumEntities()).toBe(0)
    expect(surface().find_entities()).toEqual([])

    pressUndo(ctx.player)
    for (const entity of [...rails, ...train]) {
      expect(ctx.project.content.hasEntity(entity)).toBe(true)
      ctx.assertEntityCorrect(entity, false)
    }
  })

  test("only the rails under one carriage: it becomes an error, and stays in the project", () => {
    const [locomotive, wagon1, wagon2] = buildTrain(3)
    const deletedRails = getRails().filter((rail) => math.abs(rail.position.x - wagon1.position.x) <= 1)
    expect(deletedRails.length).toBeGreaterThan(0)
    forceDelete(deletedRails)

    for (const rail of deletedRails) ctx.assertEntityNotPresent(rail)
    after_ticks(2, () => {
      ctx.assertEntityCorrect(locomotive, false)
      ctx.assertEntityCorrect(wagon1, 1)
      ctx.assertEntityCorrect(wagon2, false)

      pressUndo(ctx.player)
      for (const rail of deletedRails) ctx.assertEntityCorrect(rail, false)
      ctx.assertEntityCorrect(wagon1, 1)

      useCleanupTool(wagon1)
      for (const entity of [locomotive, wagon1, wagon2]) ctx.assertEntityCorrect(entity, false)
    })
  })

  test("all rails: all carriages become errors", () => {
    const train = buildTrain(3)
    forceDelete(getRails())
    expect(getRails()).toEqual([])
    for (const entity of train) ctx.assertEntityCorrect(entity, 1)
    expect(surface().find_entities_filtered({ type: "straight-rail" })).toEqual([])
  })

  test("a rebuilt stage has no rails that are not in the project", () => {
    buildTrain(1)
    const rails = surface().find_entities_filtered({ type: "straight-rail" })
    rebuildStage(ctx.project.getStage(1)!)
    expect(rails.filter((rail) => rail.valid)).toEqual([])
  })

  const wagonOnElevatedCurve =
    "0eNqVk+FugyAUhd+F39oIilZfZVkM6p0jQzCAdk3ju++iXdt0Ltl+kQsn3zlcLhfSqAlGK7Un1YU4LcbYm7i3sgv1J6loFpEzqbIlIqJxRk0e4iAbpe5J5e0EERmNk14aHVtQwssZnhjHFcEQIVujHale0Er2Wqgg0GIAUhErpCJBojsIvkv0iyh20zga6x/EbHmNCGiPKWDDr8W51tPQgEVa9E1ohe1NfBK90eSe/Bq0ONCSp5TxNTA90IIXRyyXQBeNglqZXjovW1ef3iXWg5nXRrwJ5bATxkp0FhsyObAsSZIckVlRHHmZlUVSJBtf6hmVxqKPnpQKt33KzG6ZQcEsPHRxO9kZl7UL4mf8fIuNaTtpod1OKNthp/9m02QPnu+ws2j3tX4Q09tUPADTHSD/I5DuEnmYDedN+1Hj8Olt+zqDYTfcCRXSw4AO9+8QkRms2xA5w7crOWc8Txldli/P6xAi"
  function pasteWagonOnElevatedCurve(): ProjectEntity {
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.import_stack(wagonOnElevatedCurve)
    ctx.player.teleport([0, 0], surface())
    ctx.player.build_from_cursor({ position: pos, direction: 0, build_mode: defines.build_mode.forced })
    return ctx.project.content.allEntities().find((entity) => entity.isMovable())!
  }

  test("an elevated rail: the wagon becomes an error, and stays in the project", () => {
    const wagon = pasteWagonOnElevatedCurve()
    const [luaRail] = ctx.wp.getWorldEntity(wagon, 1)!.train!.get_rails()
    const rail = ctx.project.content.findCompatibleWithLuaEntity(luaRail, nil, 1)!

    forceDelete([rail])
    after_ticks(2, () => {
      ctx.assertEntityNotPresent(rail)
      expect(ctx.project.content.hasEntity(wagon)).toBe(true)
      ctx.assertEntityCorrect(wagon, 1)
    })
  })

  test("a wagon on elevated rails stays in the project when its stage is rebuilt", () => {
    const wagon = pasteWagonOnElevatedCurve()
    rebuildStage(ctx.project.getStage(1)!)
    after_ticks(2, () => {
      expect(ctx.project.content.hasEntity(wagon)).toBe(true)
      ctx.assertEntityCorrect(wagon, false)
    })
  })

  test("an elevated rail that dies, with the wagon on it: both are built again", () => {
    const wagon = pasteWagonOnElevatedCurve()
    const [luaRail] = ctx.wp.getWorldEntity(wagon, 1)!.train!.get_rails()
    const rail = ctx.project.content.findCompatibleWithLuaEntity(luaRail, nil, 1)!
    luaRail.destructible = true
    expect(luaRail.die()).toBe(true)
    expect(luaRail.valid).toBe(false)
    after_ticks(2, () => {
      ctx.assertEntityCorrect(rail, false)
      ctx.assertEntityCorrect(wagon, false)
    })
  })

  test.each([
    ["ground", "lab tiles"],
    ["ground", "generated terrain"],
    ["elevated", "lab tiles"],
    ["elevated", "generated terrain"],
  ] as const)("a train on %s rails is built again when the surface is cleared to %s", (layer, terrain) => {
    const lab = terrain == "lab tiles"
    if (layer == "ground") buildTrain(3)
    else pasteWagonOnElevatedCurve()
    const entities = ctx.project.content.allEntities()
    surface().generate_with_lab_tiles = lab
    after_test(() => {
      surface().generate_with_lab_tiles = true
      surface().clear()
    })
    surface().clear()
    after_ticks(lab ? 2 : 60, () => {
      for (const entity of entities) ctx.assertEntityCorrect(entity, false)
    })
  })

  test("a train on ground rails stays when elevated rails over it are deleted", () => {
    const [locomotive] = buildTrain(1)
    const elevatedRail = ctx.buildEntity(1, {
      name: "elevated-straight-rail",
      position: Pos(3, 3),
      direction: defines.direction.east,
    })
    forceDelete([elevatedRail])
    ctx.assertEntityNotPresent(elevatedRail)
    ctx.assertEntityCorrect(locomotive, false)
  })
})

test("rebuilding stage places wagon and elevated rails correctly", () => {
  const bp =
    "0eNqVk+FugyAUhd+F39oIilZfZVkM6p0jQzCAdk3ju++iXdt0Ltl+kQsn3zlcLhfSqAlGK7Un1YU4LcbYm7i3sgv1J6loFpEzqbIlIqJxRk0e4iAbpe5J5e0EERmNk14aHVtQwssZnhjHFcEQIVujHale0Er2Wqgg0GIAUhErpCJBojsIvkv0iyh20zga6x/EbHmNCGiPKWDDr8W51tPQgEVa9E1ohe1NfBK90eSe/Bq0ONCSp5TxNTA90IIXRyyXQBeNglqZXjovW1ef3iXWg5nXRrwJ5bATxkp0FhsyObAsSZIckVlRHHmZlUVSJBtf6hmVxqKPnpQKt33KzG6ZQcEsPHRxO9kZl7UL4mf8fIuNaTtpod1OKNthp/9m02QPnu+ws2j3tX4Q09tUPADTHSD/I5DuEnmYDedN+1Hj8Olt+zqDYTfcCRXSw4AO9+8QkRms2xA5w7crOWc8Txldli/P6xAi"
  const stack = ctx.player.cursor_stack!
  stack.set_stack("blueprint")
  stack.import_stack(bp)

  const wagon = ctx.surfaces[0].find_entities_filtered({ name: "cargo-wagon" })[0]
  expect(wagon).toBeNil()

  ctx.player.teleport([0, 0], ctx.surfaces[0])
  ctx.player.build_from_cursor({ position: pos, direction: 0, build_mode: defines.build_mode.forced })
  expect(ctx.project.content.allEntities().some((entity) => entity.isMovable())).toBe(true)

  rebuildAllStages(ctx.project)

  const rail = ctx.surfaces[0].find_entities_filtered({ name: "elevated-curved-rail-a" })[0]
  expect(rail).toBeAny()

  const wagon2 = ctx.surfaces[0].find_entities_filtered({ name: "cargo-wagon" })[0]
  expect(wagon2).toBeAny()
})

describe("automatic mode of new trains", () => {
  const locomotiveNumber = 100

  function setTrainBlueprint(fuel: boolean): void {
    const entities: BlueprintEntity[] = []
    for (const x of $range(-19, 19, 2)) {
      entities.push({ entity_number: entities.length + 1, name: "straight-rail", position: { x, y: 1 }, direction: 4 })
    }
    entities.push({
      entity_number: locomotiveNumber,
      name: "locomotive",
      position: { x: 5, y: 1 },
      orientation: 0.25,
      schedule: { records: [{ station: "A" }, { station: "B" }] },
      items: fuel ? [{ id: { name: "coal" }, items: { in_inventory: [{ inventory: 1, stack: 0, count: 20 }] } }] : nil,
    })
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities(entities)
  }

  function pasteTrain(fuel: boolean): void {
    setTrainBlueprint(fuel)
    ctx.player.teleport([0, 0], ctx.surfaces[0])
    ctx.player.build_from_cursor({ position: Pos(0, 0), direction: 0 })
  }

  function findTrain(): LuaTrain | nil {
    return ctx.surfaces[0].find_entities_filtered({ name: "locomotive" })[0]?.train
  }

  function expectStopped(): void {
    const train = findTrain()!
    expect(train.schedule).toBeAny()
    expect(train.manual_mode).toBe(true)
    expect(train.speed).toBe(0)
  }

  test.each([
    { label: "without a fuel request", fuel: false },
    { label: "with a fuel request", fuel: true },
  ])("pasted train $label stays in manual mode", ({ fuel }) => {
    pasteTrain(fuel)
    after_ticks(2, expectStopped)
  })

  test("train built by robots stays in manual mode after fuel is delivered", () => {
    const surface = ctx.surfaces[0]
    ctx.player.set_controller({ type: defines.controllers.god })
    after_test(() => ctx.player.set_controller({ type: defines.controllers.editor }))

    const create = (name: string, x: number, y: number): LuaEntity =>
      surface.create_entity({ name, position: { x, y }, force: "player" })!
    create("electric-energy-interface", -4, -14)
    create("substation", 0, -14)
    const roboport = create("roboport", 4, -14)
    roboport.energy = 1e8
    roboport.insert({ name: "construction-robot", count: 50 })
    const chest = create("passive-provider-chest", 0, -10)
    chest.insert({ name: "rail", count: 100 })
    chest.insert({ name: "locomotive", count: 1 })
    chest.insert({ name: "coal", count: 50 })

    pasteTrain(true)
    expect(findTrain()).toBeNil()

    async(2000)
    let ticksSinceFueled = 0
    on_tick(() => {
      const locomotive = findTrain()?.front_stock
      if (!locomotive || locomotive.get_fuel_inventory()!.is_empty()) return
      ticksSinceFueled++
      if (ticksSinceFueled < 5) return
      expectStopped()
      done()
    })
  })

  test("rebuilt train stays in manual mode", () => {
    pasteTrain(false)
    after_ticks(2, () => {
      expectStopped()
      rebuildStage(ctx.project.getStage(1)!)
      after_ticks(2, expectStopped)
    })
  })

  test("hand-placed train can be set to automatic before adding a schedule", () => {
    const train = createRollingStock(ctx.surfaces[0], nil, true).train!
    train.manual_mode = false
    after_ticks(2, () => {
      train.schedule = { current: 1, records: [{ station: "A" }, { station: "B" }] }
      after_ticks(2, () => {
        expect(train.manual_mode).toBe(false)
      })
    })
  })

  test("pasted train can be set to automatic afterwards", () => {
    pasteTrain(false)
    after_ticks(2, () => {
      expectStopped()
      findTrain()!.manual_mode = false
      after_ticks(2, () => {
        expect(findTrain()!.manual_mode).toBe(false)
      })
    })
  })
})
