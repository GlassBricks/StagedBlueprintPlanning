import { LuaEntity, PlayerIndex } from "factorio:runtime"
import expect, { mock } from "tstl-expect"
import { getTempBpItemStack } from "../../../entity/save-load"
import { Events } from "../../../lib"
import { Pos } from "../../../lib/geometry"
import { reviveGhost } from "../../test-util"
import { pos, setupEventHandlerTests } from "./_test-setup"

const ctx = setupEventHandlerTests()
const worldEdits = () => ctx.getProject().getWorldEdits()

/** Its build event is not counted as a call. */
function createEntity(name: string): LuaEntity {
  const entity = ctx.getSurface().create_entity({ name, position: pos, raise_built: true, force: "player" })!
  mock.clear(worldEdits())
  return entity
}

describe("add", () => {
  test("script raised built", () => {
    const entity = ctx.getSurface().create_entity({
      name: "iron-chest",
      position: pos,
      raise_built: true,
    })!
    expect(entity).toBeAny()
    expect(worldEdits().onEntityCreated).toHaveBeenCalledWith(entity, 1, nil)
  })
  test("does not run create if raised by this mod", () => {
    const entity = ctx.getSurface().create_entity({
      name: "iron-chest",
      position: pos,
      raise_built: false,
    })!
    script.raise_script_built({ entity })
    expect(worldEdits().onEntityCreated).not.toHaveBeenCalled()
    ctx.setExpectedNumCalls(0)
  })
})

describe("delete", () => {
  let entity: LuaEntity
  before_each(() => {
    entity = createEntity("iron-chest")
  })
  test("script raised destroy", () => {
    Events.raiseFakeEventNamed("script_raised_destroy", { entity })
    expect(worldEdits().onEntityDeleted).not.toHaveBeenCalled()
    after_ticks(1, () => {
      expect(worldEdits().onEntityDeleted).toHaveBeenCalledWith(expect._, 1)
    })
  })
  test.each(["on_undo_applied", "on_redo_applied"] as const)("script raised destroy goes through on %s", (event) => {
    Events.raiseFakeEventNamed("script_raised_destroy", { entity })
    Events.raiseFakeEventNamed(event, { player_index: 1 as PlayerIndex, actions: [] })
    expect(worldEdits().onEntityDeleted).toHaveBeenCalledWith(expect._, 1)
  })
  test("script raised destroy, then build of an upgrade, is an update", () => {
    const oldDirection = entity.direction
    entity.destroy({ raise_destroy: true })
    const newEntity = ctx.getSurface().create_entity({
      name: "steel-chest",
      position: pos,
      raise_built: true,
      force: "player",
    })!
    expect(worldEdits().onEntityPossiblyUpdated).toHaveBeenCalledWith(newEntity, 1, oldDirection, nil)
  })
  test("does not run delete if raised by this mod", () => {
    script.raise_script_destroy({ entity })
    expect(worldEdits().onEntityDeleted).not.toHaveBeenCalled()
    ctx.setExpectedNumCalls(0)
  })
})

describe("update", () => {
  let entity: LuaEntity
  before_each(() => {
    entity = createEntity("inserter")
  })
  test("rotate", () => {
    const oldDirection = entity.direction
    entity.rotate({ by_player: 1 as PlayerIndex })
    expect(worldEdits().onEntityRotated).toHaveBeenCalledWith(entity, 1, oldDirection, 1)
  })
})

describe("upgrade", () => {
  let entity: LuaEntity
  before_each(() => {
    entity = createEntity("inserter")
  })

  test("marked for upgrade", () => {
    entity.order_upgrade({
      force: "player",
      target: "fast-inserter",
    })
    expect(worldEdits().onEntityMarkedForUpgrade).toHaveBeenCalledWith(entity, 1, nil)
  })
  test("marked to rotate", () => {
    entity.order_upgrade({
      force: "player",
      target: "inserter",
    })
    expect(worldEdits().onEntityMarkedForUpgrade).toHaveBeenCalledWith(entity, 1, nil)
  })
})

describe("robot actions", () => {
  const setupBlueprint =
    "0eNqF0e9qxCAMAPB3yWc9rv/o6quMcVgv7QSronasK777aY/J4Arzi0SSXyTZYVQrWid1ALaDFEZ7YO87eDlrrvJb2CwCAxlwAQKaLzlyZjTWuACRgNR3/AZWxQ8CqIMMEp/GEWw3vS4jupTwWk3AGp8KjM6dMpKSNmC0usZIXoS6CH7hSlFUKIKTglqj8ARrLt0vd+nOwKaAyszSh0SJT/SB+mAcn8/M9j+zLWb5Hmp080bTkNFNXJyyT3RI8xzXaUJ38/InIdW1nDzfYwvsz9IIfKHzB1S/VW0/1H03NH26Y3wA6bmb8w=="
  before_each(() => {
    const surface = ctx.getSurface()
    const stack = getTempBpItemStack()
    stack.import_stack(setupBlueprint)
    const ghosts = stack.build_blueprint({
      surface,
      position: pos,
      force: "player",
    })
    ghosts.forEach((ghost) => reviveGhost(ghost))
    const roboport = surface.find_entities_filtered({
      type: "roboport",
      limit: 1,
    })[0]
    roboport.insert("construction-robot")
    const storageChest = surface.find_entities_filtered({
      name: "storage-chest",
      limit: 1,
    })[0]
    storageChest.insert("iron-chest")
  })
  test("build", () => {
    const surface = ctx.getSurface()
    assert(
      surface.create_entity({
        name: "entity-ghost",
        inner_name: "iron-chest",
        position: Pos(4.5, 0.5),
        force: "player",
      }),
    )
    after_ticks(120, () => {
      const chest = surface.find_entities_filtered({
        name: "iron-chest",
        limit: 1,
      })[0]
      expect(chest).toBeAny()
      expect(worldEdits().onEntityCreated).toHaveBeenCalledWith(chest, 1, nil)
    })
  })

  test("mine", () => {
    const surface = ctx.getSurface()
    const minePos = Pos(4.5, 0.5)
    const chest = surface.create_entity({
      name: "iron-chest",
      position: minePos,
      force: "player",
    })!
    chest.order_deconstruction("player")
    after_ticks(120, () => {
      expect(worldEdits().onEntityDeleted).toHaveBeenCalledWith(expect._, 1)
    })
  })
})
