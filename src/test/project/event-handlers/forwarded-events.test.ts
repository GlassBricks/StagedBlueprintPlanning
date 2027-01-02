// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, PlayerIndex } from "factorio:runtime"
import expect from "tstl-expect"
import { Events } from "../../../lib"
import { Pos } from "../../../lib/geometry"
import { ProjectEntity } from "../../../project/content/ProjectEntity"
import { setupEntityIntegrationTest } from "../../integration/integration-test-util"

// Most of these events are faked, as the API can't do what raises them.
const ctx = setupEntityIntegrationTest(3)

describe("an entity was changed", () => {
  let entity: ProjectEntity
  let worldEntity: LuaEntity
  before_each(() => {
    entity = ctx.buildEntity(1)
    worldEntity = ctx.wp.getWorldEntity(entity, 1)!
    worldEntity.inserter_stack_size_override = 3
    expect(entity.firstValue).toMatchTable({ override_stack_size: 1 })
  })

  const player_index = 1 as PlayerIndex
  test.each<[name: string, raise: () => void]>([
    [
      "on_gui_closed",
      () => {
        ctx.player.opened = nil
        ctx.player.opened = worldEntity
        ctx.player.opened = nil
      },
    ],
    [
      "on_entity_settings_pasted",
      () => {
        const source = ctx.createEntity(1, { position: Pos(14.5, 10.5) })
        source.inserter_stack_size_override = 3
        worldEntity.inserter_stack_size_override = 1
        worldEntity.copy_settings(source, ctx.player)
      },
    ],
    [
      "on_player_fast_transferred",
      () =>
        Events.raiseFakeEventNamed("on_player_fast_transferred", {
          player_index,
          entity: worldEntity,
          from_player: true,
          is_split: false,
        }),
    ],
    [
      "on_player_dropped_item",
      () => Events.raiseFakeEventNamed("on_player_dropped_item", { player_index, entity: worldEntity }),
    ],
    [
      "on_player_dropped_item_into_entity",
      () => Events.raiseFakeEventNamed("on_player_dropped_item_into_entity", { player_index, entity: worldEntity }),
    ],
  ])("%s", (_, raise) => {
    raise()
    expect(entity.firstValue).toMatchTable({ override_stack_size: 3 })
    ctx.assertEntityCorrect(entity, false)
  })
})

describe("on a space platform", () => {
  const tilePos = Pos(4, 5)
  const getTile = () => ctx.project.content.tiles.get(tilePos.x, tilePos.y)
  before_each(() => ctx.project.settings.stagedTilesEnabled.set(true))

  function buildTile(): void {
    Events.raiseFakeEventNamed("on_space_platform_built_tile", {
      surface_index: ctx.surfaces[1].index,
      tile: prototypes.tile.concrete,
      tiles: [{ position: tilePos, old_tile: nil! }],
      platform: nil!,
      inventory: nil!,
      item: nil!,
    })
  }

  test("an entity was built", () => {
    const worldEntity = ctx.createEntity(2)
    Events.raiseFakeEventNamed("on_space_platform_built_entity", {
      entity: worldEntity,
      platform: nil!,
      stack: nil!,
    })
    const entity = ctx.project.content.findCompatibleWithLuaEntity(worldEntity, nil, 2)!
    expect(entity).toBeAny()
    expect(entity.firstStage).toBe(2)
    ctx.assertEntityCorrect(entity, false)
  })

  test("an entity was mined", () => {
    const entity = ctx.buildEntity(1)
    const worldEntity = ctx.wp.getWorldEntity(entity, 1)!
    Events.raiseFakeEventNamed("on_space_platform_mined_entity", {
      entity: worldEntity,
      platform: nil!,
      buffer: nil!,
    })
    ctx.assertEntityNotPresent(entity)
  })

  test("a tile was built", () => {
    buildTile()
    expect(getTile()?.getTileAtStage(1)).toBeNil()
    expect(getTile()?.getTileAtStage(2)).toBe("concrete")
  })

  test("a tile was mined", () => {
    buildTile()
    Events.raiseFakeEventNamed("on_space_platform_mined_tile", {
      surface_index: ctx.surfaces[1].index,
      tiles: [{ position: tilePos, old_tile: nil! }],
      platform: nil!,
    })
    expect(getTile()).toBeNil()
  })
})
