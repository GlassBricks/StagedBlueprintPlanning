// Copyright (c) 2022-2025 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import {
  BlueprintEntityWrite,
  CarBlueprintEntity,
  InserterBlueprintEntity,
  LuaAssemblingMachineControlBehavior,
  LuaEntity,
  LuaInserterControlBehavior,
  LuaSurface,
  ScriptRaisedBuiltEvent,
} from "factorio:runtime"
import expect from "tstl-expect"
import { Prototypes } from "../../constants"
import { Entity, UnstagedEntityProps } from "../../entity/Entity"
import { elevatedRailTypes, isPreviewEntity } from "../../entity/prototype-info"
import { canBeAnyDirection, createEntity, createPreviewEntity, saveEntity, updateEntity } from "../../entity/save-load"
import { assert, crossProduct, Events } from "../../lib"
import { Pos, Position } from "../../lib/geometry"
import { _deleteAllProjects, createProject, Project } from "../../project/Project"
import { createRollingStocks } from "./createRollingStock"
import { moduleInsertPlan, simpleInsertPlan } from "./entity-util"

let surface: LuaSurface
let itemRequestProxyExpected = false
before_each(() => {
  surface = game.surfaces[1]
  surface.find_entities().forEach((e) => e.destroy())
})
after_each(() => {
  const requestProxies = surface.find_entities_filtered({ name: "item-request-proxy" })
  if (!itemRequestProxyExpected) {
    expect(requestProxies).toHaveLength(0)
  } else {
    expect(requestProxies).not.toHaveLength(0)
    itemRequestProxyExpected = false
  }
})

test("saves an entity", () => {
  const entity = surface.create_entity({
    name: "inserter",
    position: { x: 12.5, y: 12.5 },
    force: "player",
    direction: defines.direction.east,
  })!
  entity.inserter_stack_size_override = 2
  const [saved] = saveEntity(entity)
  expect(saved).toEqual({ name: "inserter", override_stack_size: 2 })
  expect(entity.direction).toBe(defines.direction.east)
})

test("saves an entity with higher quality", () => {
  const entity = surface.create_entity({
    name: "inserter",
    quality: "legendary",
    position: { x: 12.5, y: 12.5 },
    force: "player",
    direction: defines.direction.east,
  })!
  const [saved] = saveEntity(entity)
  expect(saved).toEqual({ name: "inserter", quality: "legendary" })
})

const directions8 = (Object.values(defines.direction) as defines.direction[]).filter((a) => a % 2 == 0)
const rails = ["straight-rail", "curved-rail-a", "curved-rail-b", "half-diagonal-rail"]
test.each(crossProduct(rails.concat(Object.keys(elevatedRailTypes)), directions8))(
  "saves %s in direction %s",
  (name, direction) => {
    const entity = surface.create_entity({
      name,
      position: { x: 12.5, y: 12.5 },
      force: "player",
      direction,
    })!
    const expectedDirection =
      name == "straight-rail" ||
      name == "elevated-straight-rail" ||
      name == "half-diagonal-rail" ||
      name == "elevated-half-diagonal-rail"
        ? direction % 8
        : direction

    expect(entity.direction).toBe(expectedDirection)

    const [saved] = saveEntity(entity)
    expect(saved).toEqual({ name })
  },
)

test.each(["rail-signal", "rail-chain-signal"])("saves and loads elevated %s", (signalType) => {
  const supportRail = surface.create_entity({
    name: "elevated-straight-rail",
    position: { x: 13, y: 12 },
    direction: defines.direction.north,
    force: "player",
  })
  assert(supportRail)
  const entity = surface.create_entity({
    name: signalType,
    position: { x: 11.5, y: 12.5 },
    force: "player",
    rail_layer: defines.rail_layer.elevated,
  })!
  const [saved] = saveEntity(entity)
  expect(saved!).toEqual({ name: signalType, rail_layer: "elevated" })

  entity.destroy()
  const loaded = createEntity(surface, Pos(11.5, 12.5), 0, saved!, nil)
  expect(loaded).toMatchTable({
    name: signalType,
    rail_layer: defines.rail_layer.elevated,
  })
})

let events: ScriptRaisedBuiltEvent[] = []
let running = false
let destroyOnBuilt = false
before_each(() => {
  events = []
  running = true
})
after_each(() => {
  running = false
  destroyOnBuilt = false
})
Events.script_raised_built((e) => {
  if (running) {
    events.push(e)
    if (destroyOnBuilt) {
      destroyOnBuilt = false
      e.entity.destroy()
    }
  }
})

test("creates an entity", () => {
  const luaEntity = createEntity(
    surface,
    { x: 0.5, y: 0.5 },
    defines.direction.north,
    {
      name: "iron-chest",
      bar: 3,
    } as Entity,
    nil,
  )!
  expect(luaEntity).toBeAny()
  expect(luaEntity.name).toBe("iron-chest")
  expect(luaEntity.position).toEqual({ x: 0.5, y: 0.5 })
  expect(luaEntity.get_inventory(defines.inventory.chest)!.get_bar() - 1).toBe(3)
  expect(events).toHaveLength(1)
  expect(events[0]).toMatchTable({
    entity: luaEntity,
    mod_name: script.mod_name,
  } satisfies Partial<ScriptRaisedBuiltEvent>)
})

test("creates an entity with different quality", () => {
  const luaEntity = createEntity(
    surface,
    { x: 0.5, y: 0.5 },
    defines.direction.north,
    {
      name: "iron-chest",
      quality: "legendary",
    },
    nil,
  )!
  expect(luaEntity).toBeAny()
  expect(luaEntity.name).toBe("iron-chest")
  expect(luaEntity.position).toEqual({ x: 0.5, y: 0.5 })

  expect(luaEntity.quality.name).toBe("legendary")
})

test("creates a rotated assembler", () => {
  const luaEntity = createEntity(
    surface,
    { x: 0.5, y: 0.5 },
    defines.direction.east,
    {
      name: "assembling-machine-3",
      recipe: "rocket-fuel",
    } as Entity,
    nil,
  )!
  expect(luaEntity).toBeAny()
  expect(luaEntity.name).toBe("assembling-machine-3")
  expect(luaEntity.position).toEqual({ x: 0.5, y: 0.5 })
  expect(luaEntity.direction).toBe(defines.direction.east)
})

test("createEntity() sets recipe of assembling machine even if not researched", () => {
  game.forces.player.recipes["rocket-fuel"].enabled = false
  after_test(() => (game.forces.player.recipes["rocket-fuel"].enabled = true))
  const luaEntity = createEntity(
    surface,
    { x: 0.5, y: 0.5 },
    defines.direction.north,
    {
      name: "assembling-machine-3",
      recipe: "rocket-fuel",
    } as Entity,
    nil,
  )!

  expect(luaEntity).toBeAny()
  expect(luaEntity.get_recipe()[0]?.name).toBe("rocket-fuel")
})

test("does not crash if setting to non-existent recipe", () => {
  const luaEntity = createEntity(
    surface,
    { x: 0.5, y: 0.5 },
    defines.direction.north,
    {
      name: "assembling-machine-3",
      recipe: "foobar@",
    } as Entity,
    nil,
  )!
  expect(luaEntity).toBeAny()
  expect(luaEntity.get_recipe()[0]).toBeNil()
})

test("returns nil if entity becomes invalid via script", () => {
  destroyOnBuilt = true
  const luaEntity = createEntity(
    surface,
    { x: 0.5, y: 0.5 },
    defines.direction.north,
    {
      name: "iron-chest",
      bar: 3,
    } as Entity,
    nil,
  )
  expect(luaEntity).toBeNil()
})

test("creates an offshore pump anywhere", () => {
  const luaEntity = createEntity(
    surface,
    { x: 0.5, y: 0.5 },
    defines.direction.north,
    {
      name: "offshore-pump",
    },
    nil,
  )!
  expect(luaEntity).toBeAny()
  expect(luaEntity.name).toBe("offshore-pump")
  expect(luaEntity.position).toEqual({ x: 0.5, y: 0.5 })
})

test("creates an entity over items on the ground", () => {
  assert(
    surface.create_entity({
      name: "item-on-ground",
      position: { x: 0.5, y: 0.5 },
      stack: "iron-plate",
    }),
  )

  const luaEntity = createEntity(
    surface,
    { x: 0.5, y: 0.5 },
    defines.direction.north,
    {
      name: "assembling-machine-1",
    },
    nil,
  )!
  expect(luaEntity).toBeAny()
  expect(luaEntity.name).toBe("assembling-machine-1")
  expect(luaEntity.position).toEqual({ x: 0.5, y: 0.5 })
})

test("updates an entity", () => {
  const entity = surface.create_entity({
    name: "iron-chest",
    position: { x: 12.5, y: 12.5 },
    force: "player",
    bar: 3,
  })!
  const newEntity = updateEntity(
    entity,
    {
      name: "iron-chest",
      bar: 4,
    } as Entity,
    nil,
    defines.direction.north,
  )
  expect(newEntity).toBe(entity)
  expect(entity.get_inventory(defines.inventory.chest)!.get_bar() - 1).toBe(4)
})

test("updateEntity() sets recipe of assembling machine even if not researched", () => {
  game.forces.player.recipes["rocket-fuel"].enabled = false
  after_test(() => (game.forces.player.recipes["rocket-fuel"].enabled = true))
  const entity = surface.create_entity({
    name: "assembling-machine-3",
    position: { x: 12.5, y: 12.5 },
    force: "player",
  })!
  const newEntity = updateEntity(
    entity,
    {
      name: "assembling-machine-3",
      recipe: "rocket-fuel",
    } as Entity,
    nil,
    defines.direction.north,
  )
  expect(newEntity).toBe(entity)
  expect(entity.get_recipe()[0]?.name).toBe("rocket-fuel")
})

test("sets recipe with different quality than normal", () => {
  game.forces.player.recipes["rocket-fuel"].enabled = false
  after_test(() => (game.forces.player.recipes["rocket-fuel"].enabled = true))
  const entity = surface.create_entity({
    name: "assembling-machine-3",
    position: { x: 12.5, y: 12.5 },
    force: "player",
  })!
  const newEntity = updateEntity(
    entity,
    {
      name: "assembling-machine-3",
      recipe: "rocket-fuel",
      recipe_quality: "legendary",
    } as Entity,
    nil,
    defines.direction.north,
  )
  expect(newEntity).toBe(entity)
  const [recipe, quality] = entity.get_recipe()
  expect(recipe?.name).toBe("rocket-fuel")
  expect(quality?.name).toBe("legendary")
})

test("upgrades an entity that is not minable or destructible", () => {
  const entity = surface.create_entity({
    name: "iron-chest",
    position: { x: 12.5, y: 12.5 },
    force: "player",
  })!
  entity.minable_flag = false
  entity.destructible = false
  const newEntity = updateEntity(entity, { name: "steel-chest" }, nil, defines.direction.north)!
  expect(newEntity.name).toBe("steel-chest")
  expect(entity.valid).toBe(false)
})

test("upgrades an entity to a different quality", () => {
  const entity = surface.create_entity({
    name: "iron-chest",
    position: { x: 12.5, y: 12.5 },
    force: "player",
  })!
  const newEntity = updateEntity(entity, { name: "iron-chest", quality: "legendary" }, nil, defines.direction.north)!
  expect(newEntity).toMatchTable({
    name: "iron-chest",
    quality: { name: "legendary" },
  })
})

test("rotates an entity", () => {
  const entity = surface.create_entity({
    name: "inserter",
    position: { x: 12.5, y: 12.5 },
    force: "player",
    direction: defines.direction.east,
  })!
  const newEntity = updateEntity(entity, { name: "inserter" }, nil, defines.direction.south)
  expect(newEntity).toBe(entity)
  expect(entity.direction).toBe(defines.direction.south)
})

describe("modding API quirks", () => {
  // Validates a few quirks of modding api, that we work around/work with.

  test("a recipe-less square assembling machine cannot be created facing a non-north direction", () => {
    // A square assembling machine with no fluid recipe is rotationally symmetric, so the game
    // ignores the requested direction and places it facing north.
    const recipeless = surface.create_entity({
      name: "assembling-machine-2",
      position: { x: 12.5, y: 12.5 },
      force: "player",
      direction: defines.direction.east,
    })!
    expect(recipeless.fluids_count).toBe(0)
    expect(recipeless.direction).toBe(defines.direction.north)

    // With a fluid recipe it has a fluid box, so the direction is kept.
    const withRecipe = surface.create_entity({
      name: "assembling-machine-2",
      position: { x: 16.5, y: 12.5 },
      force: "player",
      direction: defines.direction.east,
      recipe: "rocket-fuel",
    })!
    expect(withRecipe.direction).toBe(defines.direction.east)

    // Clearing the recipe of an existing entity preserves its current direction...
    withRecipe.set_recipe(nil)
    expect(withRecipe.fluids_count).toBe(0)
    expect(withRecipe.direction).toBe(defines.direction.east)

    // ...but the direction of a recipe-less assembler cannot be set afterward either: it is a no-op.
    recipeless.direction = defines.direction.east
    expect(recipeless.direction).toBe(defines.direction.north)

    // A recipe with no fluids behaves like no recipe at all: still rotationally symmetric,
    // so direction is ignored on creation and cannot be set afterward.
    const noFluidRecipe = surface.create_entity({
      name: "assembling-machine-2",
      position: { x: 24.5, y: 12.5 },
      force: "player",
      direction: defines.direction.east,
      recipe: "electronic-circuit",
    })!
    expect(noFluidRecipe.fluids_count).toBe(0)
    expect(noFluidRecipe.direction).toBe(defines.direction.north)
    noFluidRecipe.direction = defines.direction.east
    expect(noFluidRecipe.direction).toBe(defines.direction.north)

    // BUT: a recipe-less assembler with "set recipe from signal" enabled AND connected to a
    // circuit network is no longer symmetric, so Factorio respects its direction.
    const cbAssembler = surface.create_entity({
      name: "assembling-machine-2",
      position: { x: 28.5, y: 12.5 },
      force: "player",
    })!
    const cb = cbAssembler.get_or_create_control_behavior() as LuaAssemblingMachineControlBehavior
    cb.circuit_set_recipe = true
    // changed in some 2.1 factorio version: once connected configured with
    // circuit network, can set direction, even with no recipe
    cbAssembler.direction = defines.direction.east
    expect(cbAssembler.direction).toBe(defines.direction.east)

    // once wired to a circuit network, the direction can be set
    const combinator = surface.create_entity({
      name: "constant-combinator",
      position: { x: 30.5, y: 12.5 },
      force: "player",
    })!
    cbAssembler
      .get_wire_connector(defines.wire_connector_id.circuit_green, true)
      .connect_to(combinator.get_wire_connector(defines.wire_connector_id.circuit_green, true))
    cbAssembler.direction = defines.direction.west
    expect(cbAssembler.direction).toBe(defines.direction.west)
  })

  test("createEntity() keeps direction of a circuit-controlled recipe-less assembler", () => {
    // an east-facing assembler, recipe-less, with "set recipe from signal" + a circuit connection
    const source = surface.create_entity({
      name: "assembling-machine-2",
      position: { x: 12.5, y: 12.5 },
      force: "player",
    })!
    const cb = source.get_or_create_control_behavior() as LuaAssemblingMachineControlBehavior
    cb.circuit_set_recipe = true
    const combinator = surface.create_entity({
      name: "constant-combinator",
      position: { x: 14.5, y: 12.5 },
      force: "player",
    })!
    source
      .get_wire_connector(defines.wire_connector_id.circuit_green, true)
      .connect_to(combinator.get_wire_connector(defines.wire_connector_id.circuit_green, true))
    source.direction = defines.direction.east
    expect(source.direction).toBe(defines.direction.east)

    const [value, unstagedValue] = saveEntity(source)

    const created = createEntity(surface, Pos(20.5, 12.5), defines.direction.east, value!, unstagedValue)!
    expect(created.direction).toBe(defines.direction.east)
    const createdCb = created.get_control_behavior() as LuaAssemblingMachineControlBehavior | nil
    expect(createdCb?.circuit_set_recipe).toBe(true)
  })
})

describe("updating a circuit-controlled inserter", () => {
  let pole: LuaEntity
  let inserter: LuaEntity
  before_each(() => {
    pole = surface.create_entity({
      name: "small-electric-pole",
      position: { x: 11.5, y: 12.5 },
      force: "player",
    })!
    inserter = createInserterWiredToPole(Pos(12.5, 12.5))
    const cb = inserter.get_or_create_control_behavior() as LuaInserterControlBehavior
    cb.circuit_set_stack_size = true
    cb.circuit_stack_control_signal = { type: "virtual", name: "signal-S" }
  })

  function createInserterWiredToPole(position: Position): LuaEntity {
    const result = surface.create_entity({
      name: "inserter",
      position,
      force: "player",
      direction: defines.direction.north,
    })!
    result
      .get_wire_connector(defines.wire_connector_id.circuit_red, true)
      .connect_to(pole.get_wire_connector(defines.wire_connector_id.circuit_red, true))
    return result
  }

  test("default control behavior overwrites existing control behavior", () => {
    const freshInserter = createInserterWiredToPole(Pos(14.5, 14.5))
    freshInserter.get_or_create_control_behavior()
    const [defaultCbValue] = saveEntity(freshInserter)
    freshInserter.destroy()

    expect((defaultCbValue as InserterBlueprintEntity).control_behavior).toBeAny()

    const updated = updateEntity(inserter, defaultCbValue!, nil, defines.direction.north)

    const updatedCb = updated!.get_or_create_control_behavior() as LuaInserterControlBehavior
    expect(updatedCb.circuit_set_stack_size).toBe(false)
  })

  test("nil control behavior overwrites existing control behavior", () => {
    const updated = updateEntity(inserter, { name: "inserter" }, nil, defines.direction.north)

    const updatedCb = updated!.get_or_create_control_behavior() as LuaInserterControlBehavior
    expect(updatedCb.circuit_set_stack_size).toBe(false)
  })
})

test("deletes tree in the way", () => {
  const tree = surface.create_entity({
    name: "tree-01",
    position: { x: 0.5, y: 0.5 },
  })!
  const newEntity = createEntity(
    surface,
    { x: 0.5, y: 0.5 },
    defines.direction.north,
    {
      name: "assembling-machine-1",
    },
    nil,
  )!
  expect(newEntity).toBeAny()
  expect(tree.valid).toBe(false)
})

test("deletes rocks in the way", () => {
  const rock = surface.create_entity({
    name: "huge-rock",
    position: { x: 0.5, y: 0.5 },
  })!
  const newEntity = createEntity(
    surface,
    { x: 0.5, y: 0.5 },
    defines.direction.north,
    {
      name: "assembling-machine-1",
    },
    nil,
  )!
  expect(newEntity).toBeAny()
  expect(rock.valid).toBe(false)
})

describe.each(["input", "output"] as const)("%s undergrounds", (type) => {
  const otherType = type == "output" ? "input" : "output"
  // An underground of this type and direction tunnels east
  const direction = type == "output" ? defines.direction.west : defines.direction.east
  const oppositeDirection = type == "output" ? defines.direction.east : defines.direction.west
  let project: Project
  before_each(() => {
    project = createProject("Test", 2)
    surface = project.surfaces.getSurface(1)!
  })
  after_each(() => {
    _deleteAllProjects()
  })

  test("saving an underground belt keeps its direction", () => {
    const entity = surface.create_entity({
      name: "underground-belt",
      position: { x: 12.5, y: 12.5 },
      force: "player",
      direction: defines.direction.south,
      type,
    })!
    expect(entity.direction).toBe(defines.direction.south)

    const [saved] = saveEntity(entity)
    expect(saved).toEqual({ name: "underground-belt", type })
  })

  test("creating an underground belt keeps its direction", () => {
    const luaEntity = createEntity(
      surface,
      { x: 0.5, y: 0.5 },
      defines.direction.south,
      {
        name: "underground-belt",
        type,
      } as Entity,
      nil,
    )!
    expect(luaEntity).toBeAny()
    expect(luaEntity.name).toBe("underground-belt")
    expect(luaEntity.position).toEqual({ x: 0.5, y: 0.5 })
    expect(luaEntity.direction).toBe(defines.direction.south)
  })

  test("creating a flipped underground still creates entity", () => {
    const westUnderground = surface.create_entity({
      name: "underground-belt",
      position: { x: 0.5, y: 0.5 },
      force: "player",
      direction,
      type,
    })
    assert(westUnderground)
    // The new underground faces west underground with the same type, so the game pairs them and flips the new one
    const eastUnderground = createEntity(
      surface,
      { x: 1.5, y: 0.5 },
      oppositeDirection,
      {
        name: "underground-belt",
        type,
      } as Entity,
      nil,
    )!
    expect(eastUnderground).toBeAny()
    expect(surface.find_entity("underground-belt", { x: 1.5, y: 0.5 })).toBeAny()
    expect(eastUnderground.belt_to_ground_type).toBe(otherType)
  })

  test("does not flip a pair of undergrounds of the wrong type", () => {
    const createUnderground = (x: number, undergroundType: "input" | "output") =>
      surface.create_entity({
        name: "underground-belt",
        position: { x, y: 0.5 },
        force: "player",
        direction,
        type: undergroundType,
      })!
    const leftUnderground = createUnderground(0.5, type)
    const rightUnderground = createUnderground(1.5, otherType)
    expect(leftUnderground.underground_belt_neighbour).toEqual(rightUnderground)

    const updated = updateEntity(
      leftUnderground,
      { name: "underground-belt", type: otherType } as Entity,
      nil,
      oppositeDirection,
    )

    expect(updated).toBe(leftUnderground)
    expect(leftUnderground).toMatchTable({ belt_to_ground_type: type, direction })
    expect(rightUnderground).toMatchTable({ belt_to_ground_type: otherType, direction })
  })

  test("upgrades underground", () => {
    const entity = surface.create_entity({
      name: "underground-belt",
      position: { x: 12.5, y: 12.5 },
      force: "player",
      type,
      direction: defines.direction.west,
    })!
    const updated = updateEntity(
      entity,
      {
        name: "fast-underground-belt",
        type,
      } as Entity,
      nil,
      defines.direction.west,
    )!
    expect(updated).toBeAny()
    expect(updated.name).toBe("fast-underground-belt")
    expect(updated.direction).toBe(defines.direction.west)
    expect(updated.belt_to_ground_type).toBe(type)
  })

  test("rotates underground", () => {
    const entity = surface.create_entity({
      name: "underground-belt",
      position: { x: 12.5, y: 12.5 },
      force: "player",
      type,
      direction: defines.direction.west,
    })!
    const updated = updateEntity(
      entity,
      {
        name: "underground-belt",
        type,
      } as Entity,
      nil,
      defines.direction.south,
    )!
    expect(updated).toBeAny()
    expect(updated.name).toBe("underground-belt")
    expect(updated.direction).toBe(defines.direction.south)
  })
})

test("creates loader", () => {
  const outputLoader = createEntity(
    surface,
    { x: 12.5, y: 12 },
    defines.direction.east,
    {
      name: "loader",
      type: "output",
    } as Entity,
    nil,
  )!
  expect(outputLoader.name).toBe("loader")
  expect(outputLoader.direction).toBe(defines.direction.east)
  expect(outputLoader.loader_type).toBe("output")

  const inputLoader = createEntity(
    surface,
    { x: 14.5, y: 12 },
    defines.direction.east,
    {
      name: "loader",
      type: "input",
    } as Entity,
    nil,
  )!
  expect(inputLoader.name).toBe("loader")
  expect(inputLoader.direction).toBe(defines.direction.east)
  expect(inputLoader.loader_type).toBe("input")
})

test("flips loader", () => {
  const entity = surface.create_entity({
    name: "loader",
    position: { x: 12.5, y: 12 },
    force: "player",
    direction: defines.direction.east,
  })!
  entity.loader_type = "input"
  entity.rotatable = false // should not matter
  const updated = updateEntity(
    entity,
    {
      name: "loader",
      type: "output",
    } as Entity,
    nil,
    defines.direction.east,
  )!
  expect(updated).toBe(entity)
  expect(updated.loader_type).toBe("output")
  expect(updated.rotatable).toBe(false)
})

test.each([
  ["electromagnetic-plant", "electrolyte"],
  ["oil-refinery", "advanced-oil-processing"],
  ["cryogenic-plant", "fluoroketone"],
])("mirrors machine %s with recipe %s", (machine, recipe) => {
  const entity = surface.create_entity({
    name: machine,
    position: { x: 12.5, y: 12.5 },
    force: "player",
    direction: defines.direction.north,
  })!
  entity.set_recipe(recipe)
  expect(entity.mirroring).toBe(false)

  const updated = updateEntity(
    entity,
    {
      name: machine,
      recipe,
      mirror: true,
    } as Entity,
    nil,
    defines.direction.north,
    true, // mirrored
  )!

  expect(updated).toBe(entity)
  expect(updated.direction).toBe(defines.direction.north)
  expect(updated.mirroring).toBe(true)
  expect(updated.get_recipe()[0]?.name).toBe(recipe)
})

describe("item requests", () => {
  const moduleInsertPlans = {
    none: nil,
    productivity: [moduleInsertPlan(defines.inventory.crafter_modules, 4, 0, "productivity-module")],
    speed: [
      moduleInsertPlan(defines.inventory.crafter_modules, 2, 0, "speed-module"),
      moduleInsertPlan(defines.inventory.crafter_modules, 2, 2, "speed-module-2"),
    ],
  }
  const itemInsertPlans = {
    "iron-plate": [simpleInsertPlan(defines.inventory.crafter_input, "iron-plate", 0, 2)],
    "copper-cable": [simpleInsertPlan(defines.inventory.crafter_input, "copper-cable", 1, 2)],
  }

  type Modules = "none" | "productivity" | "speed"
  type ItemRequests = "none" | "iron-plate" | "copper-cable"

  function getUnstagedValue(itemRequests: ItemRequests): UnstagedEntityProps | nil {
    return itemRequests != "none" ? { items: itemInsertPlans[itemRequests] } : nil
  }

  function checkModules(entity: LuaEntity, expected: Modules) {
    const inventory = entity.get_module_inventory()!
    if (expected == "none") {
      expect(inventory.get_contents()).toEqual({})
    } else if (expected == "productivity") {
      expect(inventory.get_item_count()).toBe(4)
      expect(inventory.get_item_count("productivity-module")).toBe(4)
    } else {
      expect(inventory.get_item_count()).toBe(4)
      expect(inventory.get_item_count("speed-module")).toBe(2)
      expect(inventory.get_item_count("speed-module-2")).toBe(2)
    }
  }

  function checkItemRequests(entity: LuaEntity, expected: ItemRequests) {
    const proxy = entity.item_request_proxy
    if (expected == "none") {
      expect(proxy).toBeNil()
    } else {
      expect(proxy?.insert_plan).toEqual(itemInsertPlans[expected])
      itemRequestProxyExpected = true
    }
  }

  test.each<{ modules: Modules; itemRequests: ItemRequests }>([
    { modules: "none", itemRequests: "iron-plate" },
    { modules: "productivity", itemRequests: "none" },
    { modules: "productivity", itemRequests: "iron-plate" },
  ])("creates entity with modules: $modules, item requests: $itemRequests", ({ modules, itemRequests }) => {
    const luaEntity = createEntity(
      surface,
      { x: 0.5, y: 0.5 },
      defines.direction.north,
      {
        name: "assembling-machine-3",
        recipe: "electronic-circuit",
        items: moduleInsertPlans[modules],
      } as Entity,
      getUnstagedValue(itemRequests),
    )!

    expect(luaEntity).toBeAny()
    checkItemRequests(luaEntity, itemRequests)
    checkModules(luaEntity, modules)
  })

  test("creates entity with only item requests and no settings", () => {
    const luaEntity = createEntity(
      surface,
      { x: 0.5, y: 0.5 },
      defines.direction.north,
      {
        name: "iron-chest",
      },
      getUnstagedValue("iron-plate"),
    )!

    expect(luaEntity).toBeAny()
    checkItemRequests(luaEntity, "iron-plate")
  })

  // lots of cases since lots of bugs...
  test.each<{ oldModules: Modules; oldRequests: ItemRequests; newModules: Modules; newRequests: ItemRequests }>([
    // creation
    { oldModules: "none", oldRequests: "none", newModules: "none", newRequests: "iron-plate" },
    { oldModules: "none", oldRequests: "none", newModules: "productivity", newRequests: "none" },
    { oldModules: "none", oldRequests: "none", newModules: "productivity", newRequests: "iron-plate" },
    // deletion
    { oldModules: "productivity", oldRequests: "iron-plate", newModules: "none", newRequests: "none" },
    { oldModules: "productivity", oldRequests: "none", newModules: "none", newRequests: "none" },
    { oldModules: "none", oldRequests: "iron-plate", newModules: "none", newRequests: "none" },
    // changing
    { oldModules: "productivity", oldRequests: "iron-plate", newModules: "speed", newRequests: "copper-cable" },
    { oldModules: "productivity", oldRequests: "none", newModules: "speed", newRequests: "none" },
    { oldModules: "none", oldRequests: "iron-plate", newModules: "none", newRequests: "copper-cable" },
    { oldModules: "productivity", oldRequests: "iron-plate", newModules: "productivity", newRequests: "copper-cable" },
    { oldModules: "productivity", oldRequests: "iron-plate", newModules: "speed", newRequests: "iron-plate" },
    // combination
    { oldModules: "productivity", oldRequests: "iron-plate", newModules: "none", newRequests: "copper-cable" },
    { oldModules: "productivity", oldRequests: "none", newModules: "none", newRequests: "copper-cable" },
    { oldModules: "none", oldRequests: "iron-plate", newModules: "speed", newRequests: "none" },
    { oldModules: "none", oldRequests: "none", newModules: "speed", newRequests: "copper-cable" },
  ])(
    "changes modules: $oldModules -> $newModules, item requests: $oldRequests -> $newRequests",
    ({ oldModules, oldRequests, newModules, newRequests }) => {
      const entity = createEntity(
        surface,
        { x: 0.5, y: 0.5 },
        defines.direction.north,
        {
          name: "assembling-machine-3",
          recipe: "electronic-circuit",
          items: moduleInsertPlans[oldModules],
        } as Entity,
        getUnstagedValue(oldRequests),
      )!
      const newEntity = updateEntity(
        entity,
        {
          name: "assembling-machine-3",
          items: moduleInsertPlans[newModules],
        },
        getUnstagedValue(newRequests),
        defines.direction.north,
      )!

      expect(newEntity).toBeAny()
      checkItemRequests(newEntity, newRequests)
      checkModules(newEntity, newModules)
    },
  )

  test("updating an entity removes items if it matches requests exactly", () => {
    const chest = surface.create_entity({
      name: "iron-chest",
      position: { x: 0.5, y: 0.5 },
      force: "player",
    })!
    const slot = 2
    const itemCount = 2
    const inventory = chest.get_inventory(defines.inventory.chest)!
    inventory[slot].set_stack({ name: "iron-plate", count: itemCount })
    inventory[slot + 1].set_stack({ name: "copper-plate", count: itemCount })
    const insertPlan = simpleInsertPlan(defines.inventory.chest, "iron-plate", slot, itemCount)

    const newEntity = updateEntity(chest, { name: "iron-chest" }, { items: [insertPlan] }, defines.direction.north)!

    expect(newEntity).toBe(chest)
    expect(inventory.get_item_count("iron-plate")).toBe(0)
    expect(inventory.get_item_count("copper-plate")).toBe(itemCount)
    expect(chest.item_request_proxy?.insert_plan).toEqual([insertPlan])

    itemRequestProxyExpected = true
  })
})

test("saves and loads an entity with modules", () => {
  const entity = surface.create_entity({
    name: "lab",
    position: { x: 0.5, y: 0.5 },
    force: "player",
  })!
  entity.get_inventory(defines.inventory.lab_modules)!.insert({ name: "speed-module", count: 2 })

  const [saved] = saveEntity(entity)
  expect(saved?.items?.[0]?.items).toEqual({
    in_inventory: [
      { inventory: defines.inventory.lab_modules, stack: 0 },
      { inventory: defines.inventory.lab_modules, stack: 1 },
    ],
  })
  expect(saved).toEqual({
    name: "lab",
    items: [
      {
        id: { name: "speed-module" },
        items: expect.anything(),
      },
    ],
  })

  entity.destroy()

  const newEntity = createEntity(surface, { x: 0.5, y: 0.5 }, defines.direction.north, saved as Entity, nil)!
  expect(newEntity).toBeAny()
  expect(newEntity.get_inventory(defines.inventory.lab_modules)!.get_contents()).toEqual([
    {
      name: "speed-module",
      count: 2,
      quality: "normal",
    },
  ])
})

test("updating rolling stock does nothing", () => {
  const [locomotive] = createRollingStocks(surface, "locomotive", "cargo-wagon")
  const oldPosition = locomotive.position
  const newValue = {
    name: "locomotive",
    orientation: 0,
    position: { x: 0.5, y: 0.5 },
  } as Entity
  const newEntity = updateEntity(locomotive, newValue, nil, defines.direction.north)!
  expect(newEntity).toBe(locomotive)
  expect(locomotive.position).toEqual(oldPosition)
})

test("saves and loads a vehicle with grid", () => {
  const vehicle = surface.create_entity({
    name: "tank",
    position: { x: 0.5, y: 0.5 },
    force: "player",
  })!
  vehicle.grid!.put({ name: "solar-panel-equipment" })

  const [saved, unstagedValue] = saveEntity(vehicle)
  assume<CarBlueprintEntity>(saved)
  expect(saved?.grid).toBeAny()
  expect(saved?.items).toBeNil()

  vehicle.destroy()

  const loaded = createEntity(surface, { x: 0.5, y: 0.5 }, defines.direction.north, saved, unstagedValue)!
  expect(loaded).toBeAny()
  expect(loaded.name).toBe("tank")
  expect(loaded.grid!.equipment).toHaveLength(1)
  expect(loaded.grid!.equipment[0].name).toBe("solar-panel-equipment")
  itemRequestProxyExpected = true
})

test("createPreviewEntity()", () => {
  const preview = createPreviewEntity(
    surface,
    {
      x: 12.5,
      y: 12.5,
    },
    defines.direction.east,
    Prototypes.PreviewEntityPrefix + "iron-chest",
  )
  expect(preview).toMatchTable({
    position: { x: 12.5, y: 12.5 },
    name: Prototypes.PreviewEntityPrefix + "iron-chest",
    destructible: false,
    minable: false,
    rotatable: false,
  })
  expect(isPreviewEntity(preview!)).toBe(true)
  // events NOT raised for preview entities
  expect(events).toHaveLength(0)
})

test("canBeAnyDirection()", () => {
  // only true if is an assembling machine with no fluid inputs
  const assembler = surface.create_entity({
    name: "assembling-machine-3",
    position: { x: 12.5, y: 12.5 },
    force: "player",
  })!
  expect(canBeAnyDirection(assembler)).toBe(true)
  assembler.set_recipe("rocket-fuel")
  expect(canBeAnyDirection(assembler)).toBe(false)

  const chest = surface.create_entity({
    name: "iron-chest",
    position: { x: 0.5, y: 0.5 },
    force: "player",
  })!
  expect(canBeAnyDirection(chest)).toBe(false)
})

describe("EditorExtensions support", () => {
  test("creates and updates infinity loader", () => {
    const loader = createEntity(
      surface,
      { x: 12.5, y: 12 },
      defines.direction.east,
      {
        name: "ee-infinity-loader",
        type: "input",
        filters: [{ index: 1, name: "iron-plate" }],
      } satisfies Partial<BlueprintEntityWrite> as Entity,
      nil,
    )!
    expect(loader).toBeAny()
    expect(loader.name).toBe("ee-infinity-loader")
    expect(loader.get_filter(1)).toEqual({ name: "iron-plate" })

    const updated = updateEntity(
      loader,
      {
        name: "ee-infinity-loader",
        type: "output",
        filters: [{ index: 1, name: "copper-plate" }],
      } satisfies Partial<BlueprintEntityWrite> as Entity,
      nil,
      defines.direction.east,
    )!

    expect(updated).toBeAny()
    expect(updated.name).toBe("ee-infinity-loader")
    expect(updated.get_filter(1)).toEqual({ name: "copper-plate" })
  })
})
