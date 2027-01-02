import { LuaEntity, LuaSurface, PlayerIndex } from "factorio:runtime"
import expect, { mock } from "tstl-expect"
import { oppositedirection } from "util"
import { Events } from "../../../lib"
import { Pos, Position } from "../../../lib/geometry"
import { pos, setupEventHandlerTests } from "./_test-setup"
import direction = defines.direction

const ctx = setupEventHandlerTests()

describe("add", () => {
  test("player built entity", () => {
    const player = ctx.getPlayer()
    const surface = ctx.getSurface()
    ctx.stubRecords("onEntityCreated")
    player.cursor_stack!.set_stack("iron-chest")
    player.build_from_cursor({ position: pos })

    player.cursor_stack!.clear()
    const entity = surface.find_entities_filtered({
      position: pos,
      radius: 1,
      limit: 1,
      name: "iron-chest",
    })[0]
    expect(entity).toBeAny()
    expect(ctx.getProject().getWorldEdits().onEntityCreated).toHaveBeenCalledWith(entity, 1, 1)

    after_ticks(1, () => {
      ctx.assertUndoesRecords(1)
    })
  })
})

describe("delete", () => {
  let entity: LuaEntity
  before_each(() => {
    entity = ctx.getSurface().create_entity({
      name: "iron-chest",
      position: pos,
      raise_built: true,
      force: "player",
    })!
    mock.clear(ctx.getProject().getWorldEdits())
  })
  test("player mined entity", () => {
    ctx.getPlayer().mine_entity(entity, true)
    expect(ctx.getProject().getWorldEdits().onEntityDeleted).toHaveBeenCalledWith(expect._, 1)
  })
})

test.each([
  { label: "upgrade", rotate: false, upgrade: true },
  { label: "rotate", rotate: true, upgrade: false },
  { label: "rotate and upgrade", rotate: true, upgrade: true },
])("fast replace to $label", ({ rotate, upgrade }) => {
  const surface = ctx.getSurface()
  const player = ctx.getPlayer()
  const entity: LuaEntity = surface.create_entity({
    name: "inserter",
    position: pos,
    raise_built: true,
    force: "player",
  })!
  mock.clear(ctx.getProject().getWorldEdits())
  const newType = upgrade ? "fast-inserter" : "inserter"
  assert(
    surface.can_fast_replace({
      name: newType,
      position: entity.position,
      force: "player",
      direction: rotate ? direction.east : nil,
    }),
    "can fast replace",
  )
  const { position } = entity
  player.cursor_stack!.set_stack(newType)
  player.build_from_cursor({ position, direction: rotate ? direction.east : nil })
  const newEntity = surface.find_entity(newType, position)!
  expect(newEntity).toBeAny()

  expect(entity.valid).toBe(false)
  expect(ctx.getProject().getWorldEdits().onEntityPossiblyUpdated).toHaveBeenCalledWith(newEntity, 1, expect._, 1)
})

test("fast replacing an underground belt updates it and its pair", () => {
  const surface = ctx.getSurface()
  const player = ctx.getPlayer()
  const u1 = surface.create_entity({
    name: "underground-belt",
    direction: direction.east,
    type: "input",
    position: pos,
    force: "player",
  })!
  expect(u1).toBeAny()
  const u2 = surface.create_entity({
    name: "underground-belt",
    direction: direction.east,
    type: "output",
    position: Pos.plus(u1.position, Pos(1, 0)),
    force: "player",
  })!
  expect(u2).toBeAny()
  const pos1 = u1.position
  const pos2 = u2.position

  player.cursor_stack!.set_stack("fast-underground-belt")

  player.build_from_cursor({
    position: pos1,
    direction: direction.east,
  })

  const newU1 = surface.find_entity("fast-underground-belt", pos1)!
  expect(newU1).toBeAny()
  const newU2 = surface.find_entity("fast-underground-belt", pos2)!
  expect(newU2).toBeAny()

  expect(ctx.getProject().getWorldEdits().onEntityCreated).not.toHaveBeenCalled()
  expect(ctx.getProject().getWorldEdits().onEntityDeleted).not.toHaveBeenCalled()

  expect(ctx.getProject().getWorldEdits().onEntityPossiblyUpdated).toHaveBeenCalledWith(newU1, 1, expect._, 1)
  expect(ctx.getProject().getWorldEdits().onEntityPossiblyUpdated).toHaveBeenCalledWith(newU2, 1, expect._, 1)
  ctx.setExpectedNumCalls(2)
})

describe("fast replace, as a held delete and a build", () => {
  let entity: LuaEntity
  before_each(() => {
    entity = ctx.getSurface().create_entity({
      name: "inserter",
      position: pos,
      raise_built: true,
      force: "player",
    })!
    mock.clear(ctx.getProject().getWorldEdits())
  })

  function fakeMine(): void {
    Events.raiseFakeEventNamed("on_player_mined_entity", {
      player_index: 1 as PlayerIndex,
      entity,
      buffer: nil!,
    })
    entity.destroy()
  }
  function fakeBuild(surface: LuaSurface, position: Position): LuaEntity {
    const newEntity = surface.create_entity({ name: "fast-inserter", position, force: "player" })!
    Events.raiseFakeEventNamed("on_built_entity", {
      player_index: 1 as PlayerIndex,
      entity: newEntity,
      consumed_items: nil!,
    })
    return newEntity
  }

  test("instant upgrade planner", () => {
    const { position, direction: oldDirection } = entity
    entity.order_upgrade({ force: "player", target: "fast-inserter", player: ctx.getPlayer() })
    expect(entity.valid).toBe(false)
    const newEntity = ctx.getSurface().find_entity("fast-inserter", position)!
    expect(ctx.getProject().getWorldEdits().onEntityPossiblyUpdated).toHaveBeenCalledWith(newEntity, 1, oldDirection, 1)
    expect(ctx.getProject().getWorldEdits().onEntityDeleted).not.toHaveBeenCalled()
  })

  test("a build in another stage does not match a held delete", () => {
    const { position } = entity
    const stage2 = ctx.getProject().getStage(2)!.getSurface()
    after_test(() => stage2.find_entities().forEach((e) => e.destroy()))

    fakeMine()
    const newEntity = fakeBuild(stage2, position)
    expect(ctx.getProject().getWorldEdits().onEntityDeleted).toHaveBeenCalledWith(expect._, 1)
    expect(ctx.getProject().getWorldEdits().onEntityCreated).toHaveBeenCalledWith(newEntity, 2, 1)
    ctx.setExpectedNumCalls(2)
  })

  test("a held delete goes through by the next tick if nothing is built", () => {
    fakeMine()
    expect(ctx.getProject().getWorldEdits().onEntityDeleted).not.toHaveBeenCalled()
    after_ticks(1, () => {
      expect(ctx.getProject().getWorldEdits().onEntityDeleted).toHaveBeenCalledWith(expect._, 1)
    })
  })

  test("a held delete goes through before a blueprint paste", () => {
    const { position } = entity
    fakeMine()
    const player = ctx.getPlayer()
    player.cursor_stack!.set_stack("blueprint")
    player.cursor_stack!.set_blueprint_entities([{ entity_number: 1, name: "iron-chest", position: pos }])
    Events.raiseFakeEventNamed("on_pre_build", {
      player_index: player.index,
      position,
      created_by_moving: false,
      direction: direction.north,
      build_mode: defines.build_mode.normal,
      flip_vertical: false,
      flip_horizontal: false,
      mirror: false,
    })
    expect(ctx.getProject().getWorldEdits().onEntityDeleted).toHaveBeenCalledWith(expect._, 1)
  })
})

describe("belt dragging", () => {
  const surface = () => ctx.getSurface()
  const player = () => ctx.getPlayer()

  function fakeNoopDrag(belt: LuaEntity): void {
    Events.raiseFakeEventNamed("on_pre_build", {
      player_index: player().index,
      position: belt.position,
      created_by_moving: true,
      direction: belt.direction,
      build_mode: defines.build_mode.normal,
      mirror: false,
      flip_vertical: false,
      flip_horizontal: false,
    })
  }
  test("building over existing belt does not call anything", () => {
    const belt = surface().create_entity({
      name: "transport-belt",
      position: pos,
      force: "player",
    })!
    player().cursor_stack!.set_stack("transport-belt")

    fakeNoopDrag(belt)

    expect(ctx.getProject().getWorldEdits().onEntityPossiblyUpdated).not.toHaveBeenCalled()
    expect(ctx.getProject().getWorldEdits().onWiresPossiblyUpdated).not.toHaveBeenCalled()
    expect(ctx.getProject().getWorldEdits().onEntityCreated).not.toHaveBeenCalled()

    const pos2 = Pos.add(pos, 0, 1)
    player().build_from_cursor({ position: pos2, direction: belt.direction })
    const newBelt = surface().find_entity("transport-belt", pos2)!
    expect(newBelt).toBeAny()

    expect(ctx.getProject().getWorldEdits().onEntityCreated).toHaveBeenCalledWith(newBelt, 1, 1)
  })

  test("fast replace with a belt in a different direction", () => {
    const belt = surface().create_entity({
      name: "transport-belt",
      position: pos,
      force: "player",
    })!
    expect(belt).toBeAny()
    player().cursor_stack!.set_stack("transport-belt")

    player().build_from_cursor({ position: pos, direction: direction.east })
    const newBelt = surface().find_entity("transport-belt", pos)!
    expect(newBelt).toBeAny()

    expect(ctx.getProject().getWorldEdits().onEntityPossiblyUpdated).toHaveBeenCalledWith(newBelt, 1, 0, 1)
  })

  test("drag over existing followed by mine", () => {
    const belt = surface().create_entity({
      name: "transport-belt",
      position: pos,
      force: "player",
    })!
    player().cursor_stack!.set_stack("transport-belt")

    fakeNoopDrag(belt)
    player().mine_entity(belt)

    expect(ctx.getProject().getWorldEdits().onEntityPossiblyUpdated).not.toHaveBeenCalled()
    expect(ctx.getProject().getWorldEdits().onWiresPossiblyUpdated).not.toHaveBeenCalled()
    expect(ctx.getProject().getWorldEdits().onEntityCreated).not.toHaveBeenCalled()
    expect(ctx.getProject().getWorldEdits().onEntityDeleted).toHaveBeenCalledWith(expect._, 1)
  })

  test("drag over existing followed by fast replace on same belt", () => {
    const belt = surface().create_entity({
      name: "transport-belt",
      position: pos,
      force: "player",
    })!
    const pos1 = belt.position
    player().cursor_stack!.set_stack("transport-belt")
    fakeNoopDrag(belt)
    player().cursor_stack!.set_stack("fast-transport-belt")
    player().build_from_cursor({ position: pos1, direction: belt.direction })
    const newBelt = surface().find_entity("fast-transport-belt", pos1)!
    expect(newBelt).toBeAny()

    expect(ctx.getProject().getWorldEdits().onEntityDeleted).not.toHaveBeenCalled()
    expect(ctx.getProject().getWorldEdits().onEntityCreated).not.toHaveBeenCalled()
    expect(ctx.getProject().getWorldEdits().onEntityPossiblyUpdated).toHaveBeenCalledWith(newBelt, 1, expect._, 1)
  })

  test("drag over existing followed by fast replace on different belt", () => {
    const belt = surface().create_entity({
      name: "transport-belt",
      position: pos,
      force: "player",
    })!
    const pos1 = belt.position
    const pos2 = Pos.plus(pos1, Pos(0, 1))
    surface().create_entity({
      name: "fast-transport-belt",
      position: pos2,
      force: "player",
    })
    player().cursor_stack!.set_stack("transport-belt")
    fakeNoopDrag(belt)
    player().build_from_cursor({ position: pos2, direction: belt.direction })
    const newBelt = surface().find_entity("transport-belt", pos2)!

    expect(ctx.getProject().getWorldEdits().onEntityDeleted).not.toHaveBeenCalled()
    expect(ctx.getProject().getWorldEdits().onEntityCreated).not.toHaveBeenCalled()
    expect(ctx.getProject().getWorldEdits().onEntityPossiblyUpdated).toHaveBeenCalledWith(newBelt, 1, expect._, 1)
  })

  test("fast replace belts with an underground belt: deletes each belt, and adds the underground belt", () => {
    for (const i of $range(1, 5)) {
      surface().create_entity({
        name: "transport-belt",
        position: Pos(0, i),
        force: "player",
      })
    }
    const u1 = surface().create_entity({
      name: "underground-belt",
      position: Pos(0.5, 0.5),
      direction: defines.direction.north,
      type: "output",
      force: "player",
      fast_replace: true,
    })
    expect(u1).toBeAny()
    player().cursor_stack!.set_stack("underground-belt")
    player().build_from_cursor({ position: Pos(0.5, 5.5), direction: defines.direction.north })

    const underground = surface().find_entity("underground-belt", Pos(0.5, 5.5))!

    expect(ctx.getProject().getWorldEdits().onEntityPossiblyUpdated).not.toHaveBeenCalled()
    expect(ctx.getProject().getWorldEdits().onEntityCreated).toHaveBeenCalledWith(underground, 1, 1)
    expect(ctx.getProject().getWorldEdits().onEntityDeleted).toHaveBeenCalledTimes(5)
    ctx.setExpectedNumCalls(6)
  })

  function fakeUndergroundDrag(u1: LuaEntity, dir: defines.direction) {
    Events.raiseFakeEventNamed("on_pre_build", {
      player_index: player().index,
      position: u1.position,
      created_by_moving: true,
      direction: dir,
      build_mode: defines.build_mode.normal,
      flip_vertical: false,
      flip_horizontal: false,
      mirror: false,
    })
  }
  describe("rotate underground by dragging calls onUndergroundBeltDragRotated", () => {
    let belt: LuaEntity
    let u1: LuaEntity

    before_each(() => {
      belt = surface().create_entity({
        name: "transport-belt",
        position: Pos(0, 0.5),
        force: "player",
      })!
      expect(belt).toBeAny()

      u1 = surface().create_entity({
        name: "underground-belt",
        position: Pos(0.5, 1.5),
        direction: defines.direction.south,
        type: "output",
        force: "player",
      })!
      expect(u1).toBeAny()
      player().cursor_stack!.set_stack("transport-belt")
    })

    test("rotates underground by dragging", () => {
      fakeNoopDrag(belt)
      fakeUndergroundDrag(u1, belt.direction)

      expect(ctx.getProject().getWorldEdits().onUndergroundBeltDragRotated).toHaveBeenCalledWith(u1, 1, 1)
    })

    test("does not count if wrong direction", () => {
      fakeNoopDrag(belt)
      fakeUndergroundDrag(u1, oppositedirection(belt.direction))

      expect(ctx.getProject().getWorldEdits().onUndergroundBeltDragRotated).not.toHaveBeenCalled()
      ctx.setExpectedNumCalls(0)
    })
    test("does not count if fast replaced with a belt", () => {
      const position = u1.position
      player().build_from_cursor({
        position,
        direction: u1.direction,
      })
      expect(ctx.getProject().getWorldEdits().onUndergroundBeltDragRotated).not.toHaveBeenCalled()
      expect(ctx.getProject().getWorldEdits().onEntityDeleted).toHaveBeenCalledWith(expect._, 1)
      const newBelt = surface().find_entity("transport-belt", position)!
      expect(ctx.getProject().getWorldEdits().onEntityCreated).toHaveBeenCalledWith(newBelt, 1, 1)
      ctx.setExpectedNumCalls(2)
    })
    test("does not count if fast replaced with a belt sideways", () => {
      const position = u1.position
      player().build_from_cursor({
        position,
        direction: belt.direction + 2,
      })
      expect(ctx.getProject().getWorldEdits().onUndergroundBeltDragRotated).not.toHaveBeenCalled()
      expect(ctx.getProject().getWorldEdits().onEntityDeleted).toHaveBeenCalledWith(expect._, 1)
      const newBelt = surface().find_entity("transport-belt", position)!
      expect(ctx.getProject().getWorldEdits().onEntityCreated).toHaveBeenCalledWith(newBelt, 1, 1)
      ctx.setExpectedNumCalls(2)
    })
  })
})

test("a blueprint that only creates ghosts calls nothing", () => {
  const player = ctx.getPlayer()
  player.set_controller({ type: defines.controllers.god })
  after_test(() => {
    player.clear_cursor()
    player.set_controller({ type: defines.controllers.editor })
  })
  player.cursor_stack!.set_stack("blueprint")
  player.cursor_stack!.set_blueprint_entities([{ entity_number: 1, name: "inserter", position: pos }])
  player.build_from_cursor({ position: pos, build_mode: defines.build_mode.forced })
  expect(ctx.getSurface().count_entities_filtered({ name: "entity-ghost" })).toBe(1)
  player.clear_cursor()
  ctx.setExpectedNumCalls(0)
})
