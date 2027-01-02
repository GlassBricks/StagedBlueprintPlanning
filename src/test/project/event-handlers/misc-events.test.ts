import { CustomEventId, LuaGuiElement } from "factorio:runtime"
import expect from "tstl-expect"
import { BobInserterChangedPositionEvent } from "../../../declarations/mods"
import { getPrototypeInfo } from "../../../entity/prototype-info"
import { Events } from "../../../lib"
import { Pos } from "../../../lib/geometry"
import { newProjectEntity } from "../../../project/content/ProjectEntity"
import { getCurrentlyOpenedModdedGui } from "../../../project/event-handlers"
import type { Project } from "../../../project/Project"
import { getProjectServices } from "../../../project/project-services"
import { pos, setupEventHandlerTests } from "./_test-setup"

const ctx = setupEventHandlerTests()

if (remote.interfaces.bobinserters && remote.interfaces.bobinserters.get_changed_position_event_id) {
  test("when inserter changed position, calls onEntityPossiblyUpdated", () => {
    const eventId = remote.call(
      "bobinserters",
      "get_changed_position_event_id",
    ) as CustomEventId<BobInserterChangedPositionEvent>
    const entity = ctx.getSurface().create_entity({
      name: "inserter",
      position: pos,
      force: "player",
    })!
    entity.teleport(Pos(1.5, 0))
    Events.raiseFakeEvent(eventId, { entity })

    expect(ctx.getProject().getWorldEdits().onEntityPossiblyUpdated).toHaveBeenCalledWith(entity, 1, nil, nil, nil)
  })
}

test("clearing a surface marks its entities as missing", () => {
  ctx.setExpectedNumCalls(0)
  const project = ctx.getProject() as unknown as Project
  const entity = newProjectEntity({ name: "iron-chest" }, pos, 0, 1)
  const { mutator, worldPresentation } = getProjectServices(project)
  mutator.addEntity(entity)
  after_test(() => mutator.deleteEntity(entity))
  expect(worldPresentation.getWorldEntity(entity, 1)).toBeAny()

  Events.raiseFakeEventNamed("on_surface_cleared", { surface_index: ctx.getSurface().index })

  expect(worldPresentation.getWorldEntity(entity, 1)).toBeNil()
  expect(worldPresentation.getWorldOrPreviewEntity(entity, 1)).toBeAny()
  expect(worldPresentation.getWorldEntity(entity, 2)).toBeAny()
})

test("a modded GUI is only reported as opened for the entity it was opened for", () => {
  ctx.setExpectedNumCalls(1)
  const name = next(getPrototypeInfo().mayHaveModdedGui)[0] as string
  const entity = ctx.getSurface().create_entity({ name, position: pos, force: "player" })!
  const project = ctx.getProject() as unknown as Project
  const projectEntity = newProjectEntity({ name }, entity.position, entity.direction, 1)
  const { mutator } = getProjectServices(project)
  mutator.addEntity(projectEntity)
  after_test(() => mutator.deleteEntity(projectEntity))

  const player = ctx.getPlayer()
  const player_index = player.index
  const openEntity = () =>
    Events.raiseFakeEventNamed("on_gui_opened", { player_index, entity, gui_type: defines.gui_type.entity })
  const closeEntity = () =>
    Events.raiseFakeEventNamed("on_gui_closed", { player_index, entity, gui_type: defines.gui_type.entity })

  openEntity()
  closeEntity()
  expect(getCurrentlyOpenedModdedGui(player)).toBeNil()
  Events.raiseFakeEventNamed("on_gui_opened", {
    player_index,
    element: {} as LuaGuiElement,
    gui_type: defines.gui_type.custom,
  })
  expect(getCurrentlyOpenedModdedGui(player)).toBe(projectEntity)
  Events.raiseFakeEventNamed("on_gui_closed", {
    player_index,
    element: {} as LuaGuiElement,
    gui_type: defines.gui_type.custom,
  })

  ctx.getProject().getWorldEdits().onEntityPossiblyUpdated.clear()
  openEntity()
  closeEntity()
  expect(getCurrentlyOpenedModdedGui(player)).toBeNil()
})

describe("tiles", () => {
  const tilePos = Pos(1, 2)
  describe("if tiles enabled", () => {
    before_each(() => {
      ctx.getProject().settings.stagedTilesEnabled.set(true)
    })
    after_each(() => {
      ctx.getProject().settings.stagedTilesEnabled.set(false)
    })

    test("player built tile", () => {
      Events.raiseFakeEventNamed("on_player_built_tile", {
        tile: prototypes.tile["stone-path"],
        item: nil!,
        tiles: [
          {
            position: tilePos,
            old_tile: nil!,
          },
        ],
        player_index: ctx.getPlayer().index,
        surface_index: ctx.getSurface().index,
      })

      expect(ctx.getProject().getTileActions().onTilesBuilt).toHaveBeenCalledWith(
        [{ position: tilePos, name: "stone-path" }],
        1,
      )
    })
    test("robot built tile", () => {
      Events.raiseFakeEventNamed("on_robot_built_tile", {
        surface_index: ctx.getSurface().index,
        tile: prototypes.tile["stone-path"],
        inventory: nil!,
        robot: nil!,
        item: nil!,
        tiles: [
          {
            position: tilePos,
            old_tile: nil!,
          },
        ],
      })

      expect(ctx.getProject().getTileActions().onTilesBuilt).toHaveBeenCalledWith(
        [{ position: tilePos, name: "stone-path" }],
        1,
      )
    })

    test("script built tile", () => {
      Events.raiseFakeEventNamed("script_raised_set_tiles", {
        surface_index: ctx.getSurface().index,
        tiles: [
          {
            position: tilePos,
            name: "stone-path",
          },
        ],
      })
      expect(ctx.getProject().getTileActions().onTilesBuilt).toHaveBeenCalledWith(
        [{ position: tilePos, name: "stone-path" }],
        1,
      )
    })

    test("player mined tile", () => {
      const surface = ctx.getSurface()
      surface.set_tiles([{ name: "stone-path", position: tilePos }], false, false, false, false)
      ctx.getPlayer().mine_tile(surface.get_tile(tilePos.x, tilePos.y))
      expect(ctx.getProject().getTileActions().onTilesMined).toHaveBeenCalledWith(
        [expect.tableContaining({ position: tilePos })],
        1,
      )
    })
    test("robot mined tile", () => {
      const surface = ctx.getSurface()
      surface.set_tiles([{ name: "stone-path", position: tilePos }], false, false, false, false)
      Events.raiseFakeEventNamed("on_robot_mined_tile", {
        surface_index: surface.index,
        tiles: [
          {
            position: tilePos,
            old_tile: nil!,
          },
        ],
        robot: nil!,
      })
      expect(ctx.getProject().getTileActions().onTilesMined).toHaveBeenCalledWith(
        [expect.tableContaining({ position: tilePos })],
        1,
      )
    })
  })
  describe("if tiles disabled", () => {
    before_each(() => {
      ctx.getProject().settings.stagedTilesEnabled.set(false)
    })
    after_each(() => {
      ctx.setExpectedNumCalls(0)
    })
    test("player built tile", () => {
      Events.raiseFakeEventNamed("on_player_built_tile", {
        tile: prototypes.tile["stone-path"],
        item: nil!,
        tiles: [
          {
            position: tilePos,
            old_tile: nil!,
          },
        ],
        player_index: ctx.getPlayer().index,
        surface_index: ctx.getSurface().index,
      })
    })
    test("robot built tile", () => {
      Events.raiseFakeEventNamed("on_robot_built_tile", {
        surface_index: ctx.getSurface().index,
        tile: prototypes.tile["stone-path"],
        robot: nil!,
        inventory: nil!,
        item: nil!,
        tiles: [
          {
            position: tilePos,
            old_tile: nil!,
          },
        ],
      })
    })
    test("script built tile", () => {
      Events.raiseFakeEventNamed("script_raised_set_tiles", {
        surface_index: ctx.getSurface().index,
        tiles: [
          {
            position: tilePos,
            name: "stone-path",
          },
        ],
      })
    })
    test("player mined tile", () => {
      const surface = ctx.getSurface()
      surface.set_tiles([{ name: "stone-path", position: tilePos }], false, false, false, false)
      ctx.getPlayer().mine_tile(surface.get_tile(tilePos.x, tilePos.y))
    })
    test("robot mined tile", () => {
      const surface = ctx.getSurface()
      surface.set_tiles([{ name: "stone-path", position: tilePos }], false, false, false, false)
      Events.raiseFakeEventNamed("on_robot_mined_tile", {
        surface_index: surface.index,
        tiles: [
          {
            position: tilePos,
            old_tile: nil!,
          },
        ],
        robot: nil!,
      })
    })
  })
})
