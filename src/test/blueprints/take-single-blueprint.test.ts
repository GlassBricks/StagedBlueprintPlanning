// Copyright (c) 2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaItemStack, LuaPlayer, LuaSurface, UnitNumber } from "factorio:runtime"
import expect from "tstl-expect"
import { BlueprintTakeSettings, getDefaultBlueprintSettings } from "../../blueprints/blueprint-settings"
import {
  BlueprintTakeResult,
  FirstEntityOriginalPositionTag,
  takeSingleBlueprint,
  TakeSingleBlueprintParams,
} from "../../blueprints/take-single-blueprint"
import { UnstagedEntityProps } from "../../entity/Entity"
import { updateEntity } from "../../entity/save-load"
import { BBox, Pos } from "../../lib/geometry"
import { getPlayer } from "../../lib/test/misc"
import { simpleInsertPlan } from "../entity/entity-util"

let surface: LuaSurface
let player: LuaPlayer
const bbox = BBox.around(Pos(0, 0), 10)
before_all(() => {
  surface = game.surfaces[1]
  player = getPlayer()
})
before_each(() => {
  surface.find_entities().forEach((e) => e.destroy())
  surface.build_checkerboard(bbox.expand(20))
})

function createSampleEntities() {
  const chest = surface.create_entity({
    name: "iron-chest",
    position: [0.5, 0.5],
    force: "player",
  })!
  const belt = surface.create_entity({
    name: "transport-belt",
    position: [1.5, 1.5],
    force: "player",
  })!
  return { chest, belt }
}

function takeBlueprint(params: Partial<TakeSingleBlueprintParams> = {}): {
  stack: LuaItemStack
  result: BlueprintTakeResult
} {
  const stack = player.cursor_stack!
  const result = takeSingleBlueprint({ stack, settings: getDefaultBlueprintSettings(), surface, bbox, ...params })!
  expect(result).toBeAny()
  return { stack, result }
}

test("takes blueprint, and applies settings", () => {
  const settings = {
    ...getDefaultBlueprintSettings(),
    icon3: { type: "item", name: "iron-plate" },
    snapToGrid: { x: 2, y: 3 },
    absoluteSnapping: true,
    positionOffset: { x: 1, y: 2 },
    positionRelativeToGrid: { x: 4, y: 5 },
    appendStageNumbersToIcons: true,
  } satisfies BlueprintTakeSettings

  const { chest, belt } = createSampleEntities()
  surface.set_tiles([{ name: "landfill", position: [0, 0] }])

  const { stack, result } = takeBlueprint({ settings, setOrigPositionTag: true, stageName: "foo bar 1.0" })

  expect(stack.preview_icons).toEqual([
    {
      index: 3,
      signal: { name: "iron-plate" },
    },
    {
      index: 4,
      signal: { type: "virtual", name: "signal-1" },
    },
  ])
  expect(stack.blueprint_snap_to_grid).toEqual(settings.snapToGrid)
  expect(stack.blueprint_absolute_snapping).toBe(settings.absoluteSnapping)
  expect(stack.blueprint_position_relative_to_grid).toEqual(settings.positionRelativeToGrid)
  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(2)
  // 2.1 orders blueprint entities by ascending position, so the chest (lower position) is first.
  expect(entities[0]).toMatchTable({
    name: chest.name,
    tags: { [FirstEntityOriginalPositionTag]: chest.position },
  })
  expect(entities[1]).toMatchTable({
    name: belt.name,
  })

  delete (entities[0] as any).tags
  expect(result.entities).toEqual(entities)

  expect(result.bpMapping).toEqual({
    1: chest,
    2: belt,
  })

  const tiles = stack.get_blueprint_tiles()!
  expect(tiles).toHaveLength(1)
  expect(tiles[0].position).toEqual(settings.positionOffset)
})

test("takes a blueprint that only contains tiles", () => {
  surface.set_tiles([{ name: "landfill", position: [0, 0] }])

  const { stack } = takeBlueprint()
  expect(stack.cost_to_build?.map((item) => item.name)).toEqual(["landfill"])
})

test("takes a blueprint that only contains tiles, when all entities are filtered out", () => {
  surface.create_entity({
    name: "iron-chest",
    position: [0.5, 0.5],
    force: "player",
  })
  surface.set_tiles([{ name: "landfill", position: [0, 0] }])

  const settings = {
    ...getDefaultBlueprintSettings(),
    blacklist: newLuaSet("iron-chest"),
  } satisfies BlueprintTakeSettings

  const { stack } = takeBlueprint({ settings })
  expect(stack.cost_to_build?.map((item) => item.name)).toEqual(["landfill"])
})

test("applies position offset and original position tag when an entity is blacklisted", () => {
  const settings = {
    ...getDefaultBlueprintSettings(),
    icon1: { type: "item", name: "iron-plate" },
    snapToGrid: { x: 2, y: 3 },
    absoluteSnapping: true,
    positionOffset: { x: 1, y: 2 },
    positionRelativeToGrid: { x: 4, y: 5 },
    blacklist: newLuaSet("transport-belt"),
  } satisfies BlueprintTakeSettings

  const { chest } = createSampleEntities()
  surface.set_tiles([{ name: "landfill", position: [0, 0] }])

  const { stack } = takeBlueprint({ settings, setOrigPositionTag: true })

  expect(stack.blueprint_snap_to_grid).toEqual(settings.snapToGrid)
  expect(stack.blueprint_absolute_snapping).toBe(settings.absoluteSnapping)
  expect(stack.blueprint_position_relative_to_grid).toEqual(settings.positionRelativeToGrid)

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0]).toMatchTable({
    name: chest.name,
    tags: { [FirstEntityOriginalPositionTag]: chest.position },
  })

  const tiles = stack.get_blueprint_tiles()!
  expect(tiles).toHaveLength(1)
  expect(tiles[0].position).toEqual(settings.positionOffset)
})

test("uses default icons when no icons are set", () => {
  createSampleEntities()
  surface.set_tiles([{ name: "landfill", position: [0, 0] }])

  const { stack } = takeBlueprint()

  expect(stack.preview_icons).toEqual(stack.default_icons)
})

test("applies blacklist", () => {
  const settings = {
    ...getDefaultBlueprintSettings(),
    blacklist: newLuaSet("iron-chest"),
  } satisfies BlueprintTakeSettings

  const { belt } = createSampleEntities()
  surface.set_tiles([{ name: "landfill", position: [0, 0] }])

  const { stack } = takeBlueprint({ settings })

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0]).toMatchTable({ name: belt.name })
  expect(entities[0]).not.toHaveKey("tags")
})

test("applies unit number filter", () => {
  const { chest } = createSampleEntities()
  const unitNumberFilter = newLuaSet(chest.unit_number!)

  const { stack } = takeBlueprint({ unitNumberFilter })

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0].name).toBe(chest.name)
})

test("applies item requests", () => {
  const { chest } = createSampleEntities()
  const request = simpleInsertPlan(defines.inventory.chest, "iron-plate", 1, 10)

  const itemRequests = new LuaMap<UnitNumber, UnstagedEntityProps>()
  itemRequests.set(chest.unit_number!, { items: [request] })
  const { stack } = takeBlueprint({ additionalSettings: itemRequests })

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(2)
  const chestEntity = entities.find((entity) => entity.name == chest.name)
  expect(chestEntity).toBeAny()
  expect(chestEntity!.items).toEqual([request])
})

test.each(["steel-furnace", "burner-inserter"])("handles fuel requests in %s", (entityName) => {
  const entity = surface.create_entity({
    name: entityName,
    position: [0.5, 0.5],
    force: "player",
  })!

  const fuelRequest = simpleInsertPlan(defines.inventory.fuel, "coal", 0, 5)
  updateEntity(entity, { name: entityName }, { items: [fuelRequest] }, 0)

  const proxy = entity.item_request_proxy
  expect(proxy).toBeAny()
  expect(proxy?.insert_plan).toEqual([fuelRequest])

  const itemRequests = new LuaMap<UnitNumber, UnstagedEntityProps>()
  itemRequests.set(entity.unit_number!, { items: [fuelRequest] })
  const { stack } = takeBlueprint({ additionalSettings: itemRequests })

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  const blueprintEntity = entities.find((e) => e.name == entity.name)
  expect(blueprintEntity).toBeAny()
  expect(blueprintEntity!.items).toEqual([fuelRequest])
})

test("includes whitelisted entities not in the unit number filter", () => {
  const { belt } = createSampleEntities()
  const unitNumberFilter = newLuaSet(-1 as UnitNumber)

  const settings: BlueprintTakeSettings = {
    ...getDefaultBlueprintSettings(),
    additionalWhitelist: newLuaSet(belt.name),
  }

  const { stack } = takeBlueprint({ settings, unitNumberFilter })

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0].name).toBe(belt.name)
})

test("always includes ghosts", () => {
  const ghost = surface.create_entity({
    name: "entity-ghost",
    inner_name: "transport-belt",
    position: [0.5, 0.5],
    force: "player",
  })!
  expect(ghost.name).toBe("entity-ghost")

  const unitNumberFilter = newLuaSet(ghost.unit_number!)

  const { stack } = takeBlueprint({ unitNumberFilter })

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0].name).toBe("transport-belt")
})
