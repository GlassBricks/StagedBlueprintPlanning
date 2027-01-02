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

test("a modded GUI is only reported as opened for the entity it was opened for", () => {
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
  const affectedTiles = [{ position: tilePos, old_tile: nil! }]

  const builds = [
    {
      label: "player built tile",
      raise: () =>
        Events.raiseFakeEventNamed("on_player_built_tile", {
          tile: prototypes.tile["stone-path"],
          item: nil!,
          tiles: affectedTiles,
          player_index: ctx.getPlayer().index,
          surface_index: ctx.getSurface().index,
        }),
    },
    {
      label: "robot built tile",
      raise: () =>
        Events.raiseFakeEventNamed("on_robot_built_tile", {
          surface_index: ctx.getSurface().index,
          tile: prototypes.tile["stone-path"],
          inventory: nil!,
          robot: nil!,
          item: nil!,
          tiles: affectedTiles,
        }),
    },
    {
      label: "script built tile",
      raise: () =>
        Events.raiseFakeEventNamed("script_raised_set_tiles", {
          surface_index: ctx.getSurface().index,
          tiles: [{ position: tilePos, name: "stone-path" }],
        }),
    },
  ]
  const mines = [
    {
      label: "player mined tile",
      raise: () => {
        setStonePath()
        ctx.getPlayer().mine_tile(ctx.getSurface().get_tile(tilePos.x, tilePos.y))
      },
    },
    {
      label: "robot mined tile",
      raise: () => {
        setStonePath()
        Events.raiseFakeEventNamed("on_robot_mined_tile", {
          surface_index: ctx.getSurface().index,
          tiles: affectedTiles,
          robot: nil!,
        })
      },
    },
  ]
  function setStonePath(): void {
    ctx.getSurface().set_tiles([{ name: "stone-path", position: tilePos }], false, false, false, false)
  }

  describe("if tiles enabled", () => {
    before_each(() => {
      ctx.getProject().settings.stagedTilesEnabled.set(true)
    })
    after_each(() => {
      ctx.getProject().settings.stagedTilesEnabled.set(false)
    })

    test.each(builds)("$label", ({ raise }) => {
      raise()
      expect(ctx.getProject().getWorldEdits().onTilesBuilt).toHaveBeenCalledWith(
        [{ position: tilePos, name: "stone-path" }],
        1,
      )
    })
    test.each(mines)("$label", ({ raise }) => {
      raise()
      expect(ctx.getProject().getWorldEdits().onTilesMined).toHaveBeenCalledWith(
        [expect.tableContaining({ position: tilePos })],
        1,
      )
    })
  })

  describe("if tiles disabled", () => {
    before_each(() => {
      ctx.getProject().settings.stagedTilesEnabled.set(false)
    })
    test.each([...builds, ...mines])("$label: calls nothing", ({ raise }) => {
      raise()
      ctx.setExpectedNumCalls(0)
    })
  })
})
