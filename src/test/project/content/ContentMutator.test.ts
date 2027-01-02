import expect, { mock } from "tstl-expect"
import { first } from "../../../lib"
import { ContentMutator, StageMoveResult } from "../../../project/content/ContentMutator"
import { _assertCorrect, InternalProjectContent, newProjectContent } from "../../../project/content/ProjectContent"
import {
  newProjectEntity,
  ProjectEntity,
  StageNumber,
  UndergroundBeltProjectEntity,
} from "../../../project/content/ProjectEntity"
import { ProjectWireConnection, wireConnectionEquals } from "../../../project/content/wire-connection"
import { newNilPlaceholder } from "../../../utils/diff-value"
import { ContentObserver, ObservedContentMutator } from "./ObservedContentMutator"

function createMockObserver(): mock.MockedObject<ContentObserver> {
  return mock.all<ContentObserver>(
    {
      onEntityAdded() {},
      onEntityDeleted() {},
      onEntityChanged() {},
      onEntityLastStageChanged() {},
      onWiresChanged() {},
      onTileChanged() {},
    },
    true,
  )
}

function makeEntity(x: number = 0, stage: StageNumber = 1): ProjectEntity {
  return newProjectEntity({ name: "inserter" }, { x, y: 0 }, 0, stage)
}

function makeWireConnection(
  from: ProjectEntity,
  to: ProjectEntity,
  connectorId: defines.wire_connector_id = defines.wire_connector_id.circuit_red,
): ProjectWireConnection {
  return { fromEntity: from, toEntity: to, fromId: connectorId, toId: connectorId }
}

let content: InternalProjectContent
let mutator: ContentMutator
let observer: mock.MockedObject<ContentObserver>

before_each(() => {
  content = newProjectContent()
  observer = createMockObserver()
  mutator = new ObservedContentMutator(content, observer)
})
after_each(() => {
  _assertCorrect(content)
})

describe("ContentMutator", () => {
  describe("addEntity()", () => {
    test("fires onEntityAdded", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      expect(observer.onEntityAdded).toHaveBeenCalledWith(entity)
    })

    test("is an error, and does not fire, if entity already added", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityAdded.clear()
      expect(() => mutator.addEntity(entity)).toError("in use")
      expect(observer.onEntityAdded).not.toHaveBeenCalled()
    })
  })

  describe("deleteEntity()", () => {
    test("fires onEntityDeleted", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      const record = mutator.deleteEntity(entity)
      expect(observer.onEntityDeleted).toHaveBeenCalledWith(entity, record)
    })

    test("does not fire if entity not in content", () => {
      const entity = makeEntity()
      mutator.deleteEntity(entity)
      expect(observer.onEntityDeleted).not.toHaveBeenCalled()
    })
  })

  describe("onEntityChanged()", () => {
    /** Starts in stage 2, and is upgraded and has an unstaged value in stage 4. */
    let entity: ProjectEntity
    before_each(() => {
      entity = makeEntity(0, 2)
      mutator.addEntity(entity)
      mutator.applyEntityUpgrade(entity, 4, { name: "fast-inserter" })
      mutator.setEntityUnstagedValue(entity, 4, { _forTest: "bar" })
      observer.onEntityChanged.clear()
    })

    test.each<{ label: string; fromStage: StageNumber; result: unknown; write: () => unknown }>([
      {
        label: "changeEntityPosition()",
        fromStage: 2,
        result: true,
        write: () => mutator.changeEntityPosition(entity, { x: 5, y: 5 }),
      },
      {
        label: "setEntityDirection()",
        fromStage: 2,
        result: nil,
        write: () => mutator.setEntityDirection(entity, defines.direction.east),
      },
      {
        label: "setEntityFirstStage(), down",
        fromStage: 1,
        result: StageMoveResult.Updated,
        write: () => mutator.setEntityFirstStage(entity, 1)[0],
      },
      {
        label: "setEntityFirstStage(), up",
        fromStage: 2,
        result: StageMoveResult.Updated,
        write: () => mutator.setEntityFirstStage(entity, 3)[0],
      },
      {
        label: "adjustEntityValue()",
        fromStage: 3,
        result: true,
        write: () => mutator.adjustEntityValue(entity, 3, { name: "bulk-inserter" }),
      },
      {
        label: "setEntityProp()",
        fromStage: 3,
        result: true,
        write: () => mutator.setEntityProp(entity, 3, "name", "bulk-inserter"),
      },
      {
        label: "applyEntityUpgrade()",
        fromStage: 3,
        result: true,
        write: () => mutator.applyEntityUpgrade(entity, 3, { name: "bulk-inserter" }),
      },
      { label: "resetEntityValue()", fromStage: 4, result: 4, write: () => mutator.resetEntityValue(entity, 4)?.stage },
      {
        label: "resetEntityProp()",
        fromStage: 4,
        result: 4,
        write: () => mutator.resetEntityProp(entity, 4, "name")?.stage,
      },
      {
        label: "moveEntityValueDown()",
        fromStage: 2,
        result: 2,
        write: () => mutator.moveEntityValueDown(entity, 4)?.stage,
      },
      {
        label: "moveEntityPropDown()",
        fromStage: 2,
        result: 2,
        write: () => mutator.moveEntityPropDown(entity, 4, "name")?.stage,
      },
      {
        label: "setEntityUnstagedValue()",
        fromStage: 3,
        result: true,
        write: () => mutator.setEntityUnstagedValue(entity, 3, { _forTest: "bar" }),
      },
      {
        label: "setInserterPositions()",
        fromStage: 2,
        result: nil,
        write: () => mutator.setInserterPositions(entity, { x: 1, y: 0 }, { x: -1, y: 0 }),
      },
    ])("$label: fires from stage $fromStage", ({ fromStage, result, write }) => {
      expect(write()).toEqual(result)
      expect(observer.onEntityChanged).toHaveBeenCalledTimes(1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, fromStage)
    })

    test.each<{ label: string; result: unknown; write: () => unknown }>([
      {
        label: "changeEntityPosition()",
        result: false,
        write: () => mutator.changeEntityPosition(entity, { x: 0, y: 0 }),
      },
      {
        label: "adjustEntityValue()",
        result: false,
        write: () => mutator.adjustEntityValue(entity, 3, { name: "inserter" }),
      },
      { label: "setEntityProp()", result: false, write: () => mutator.setEntityProp(entity, 3, "name", "inserter") },
      {
        label: "applyEntityUpgrade()",
        result: false,
        write: () => mutator.applyEntityUpgrade(entity, 3, { name: "inserter" }),
      },
      { label: "resetEntityValue()", result: nil, write: () => mutator.resetEntityValue(entity, 3) },
      { label: "resetEntityProp()", result: nil, write: () => mutator.resetEntityProp(entity, 3, "name") },
      { label: "moveEntityValueDown()", result: nil, write: () => mutator.moveEntityValueDown(entity, 3) },
      { label: "moveEntityPropDown()", result: nil, write: () => mutator.moveEntityPropDown(entity, 3, "name") },
      {
        label: "setEntityUnstagedValue()",
        result: false,
        write: () => mutator.setEntityUnstagedValue(entity, 4, { _forTest: "bar" }),
      },
    ])("$label: does not fire if nothing changed", ({ result, write }) => {
      expect(write()).toEqual(result)
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("setEntityLastStage()", () => {
    test("fires onEntityLastStageChanged with nil if there was no last stage", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      mutator.setEntityLastStage(entity, 5)
      expect(observer.onEntityLastStageChanged).toHaveBeenCalledWith(entity, nil)
    })

    test("fires onEntityLastStageChanged with the old last stage", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      mutator.setEntityLastStage(entity, 5)
      observer.onEntityLastStageChanged.clear()
      mutator.setEntityLastStage(entity, 3)
      expect(observer.onEntityLastStageChanged).toHaveBeenCalledWith(entity, 5)
    })
  })

  describe("refused stage moves", () => {
    function addEntity(
      name: string,
      firstStage: StageNumber,
      lastStage?: StageNumber,
      direction: defines.direction = 0,
    ): ProjectEntity {
      const entity = newProjectEntity({ name }, { x: 0, y: 0 }, direction, firstStage)
      entity.setLastStage(lastStage)
      mutator.addEntity(entity)
      return entity
    }

    function expectNotMoved(entity: ProjectEntity, move: () => StageMoveResult, expected: StageMoveResult): void {
      const { firstStage, lastStage } = entity
      observer.onEntityChanged.clear()
      observer.onEntityLastStageChanged.clear()

      expect(move()).toBe(expected)
      expect(entity.firstStage).toBe(firstStage)
      expect(entity.lastStage).toBe(lastStage)
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
      expect(observer.onEntityLastStageChanged).not.toHaveBeenCalled()
    }
    function expectFirstStageNotMoved(entity: ProjectEntity, stage: StageNumber, expected: StageMoveResult): void {
      expectNotMoved(entity, () => mutator.setEntityFirstStage(entity, stage)[0], expected)
    }
    function expectLastStageNotMoved(entity: ProjectEntity, stage: StageNumber | nil, expected: StageMoveResult): void {
      expectNotMoved(entity, () => mutator.setEntityLastStage(entity, stage)[0], expected)
    }

    test("moving to the same stage changes nothing", () => {
      const entity = addEntity("inserter", 2, 4)
      expectFirstStageNotMoved(entity, 2, StageMoveResult.NoChange)
      expectLastStageNotMoved(entity, 4, StageMoveResult.NoChange)
    })

    test("the first stage can move to the last stage, but not past it", () => {
      const entity = addEntity("inserter", 2, 4)
      expectFirstStageNotMoved(entity, 5, StageMoveResult.CannotMovePastLastStage)
      expect(mutator.setEntityFirstStage(entity, 4)[0]).toBe(StageMoveResult.Updated)
      expect(entity.firstStage).toBe(4)
    })

    test("the last stage can move to the first stage, but not before it", () => {
      const entity = addEntity("inserter", 2, 4)
      expectLastStageNotMoved(entity, 1, StageMoveResult.CannotMoveBeforeFirstStage)
      expect(mutator.setEntityLastStage(entity, 2)[0]).toBe(StageMoveResult.Updated)
      expect(entity.lastStage).toBe(2)
    })

    test("the first stage can move down to another entity, but not over it", () => {
      addEntity("inserter", 1, 2)
      const entity = addEntity("fast-inserter", 5)
      expectFirstStageNotMoved(entity, 2, StageMoveResult.IntersectsAnotherEntity)
      expectFirstStageNotMoved(entity, 1, StageMoveResult.IntersectsAnotherEntity)
      expect(mutator.setEntityFirstStage(entity, 3)[0]).toBe(StageMoveResult.Updated)
      expect(entity.firstStage).toBe(3)
    })

    test("the last stage can move up to another entity, but not over it", () => {
      const entity = addEntity("inserter", 1, 2)
      addEntity("fast-inserter", 5)
      expectLastStageNotMoved(entity, 5, StageMoveResult.IntersectsAnotherEntity)
      expectLastStageNotMoved(entity, nil, StageMoveResult.IntersectsAnotherEntity)
      expect(mutator.setEntityLastStage(entity, 4)[0]).toBe(StageMoveResult.Updated)
      expect(entity.lastStage).toBe(4)
    })

    test("an entity that faces another way is in the way", () => {
      const entity = addEntity("inserter", 1, 2, defines.direction.north)
      const later = addEntity("inserter", 4, nil, defines.direction.east)
      expectFirstStageNotMoved(later, 2, StageMoveResult.IntersectsAnotherEntity)
      expectLastStageNotMoved(entity, nil, StageMoveResult.IntersectsAnotherEntity)
    })

    test("a crossing rail is not in the way", () => {
      const rail = addEntity("straight-rail", 1, 2, defines.direction.north)
      const crossing = addEntity("straight-rail", 3, nil, defines.direction.east)
      expect(mutator.setEntityFirstStage(crossing, 1)[0]).toBe(StageMoveResult.Updated)
      expect(mutator.setEntityLastStage(rail, nil)[0]).toBe(StageMoveResult.Updated)
    })

    test("a persistent entity stays in every stage", () => {
      const hub = addEntity("space-platform-hub", 1)
      expectFirstStageNotMoved(hub, 2, StageMoveResult.EntityIsPersistent)
      expectLastStageNotMoved(hub, 2, StageMoveResult.EntityIsPersistent)
    })

    test("a vehicle's last stage only moves with its first stage", () => {
      const car = addEntity("car", 2)
      expectLastStageNotMoved(car, 3, StageMoveResult.NoChange)
      expect(mutator.setEntityFirstStage(car, 4)[0]).toBe(StageMoveResult.Updated)
      expect(car.firstStage).toBe(4)
      expect(car.lastStage).toBe(4)
    })
  })

  describe("setStagedData()", () => {
    test("replaces all staged data, and fires onEntityChanged once", () => {
      const entity = makeEntity(0, 2)
      mutator.addEntity(entity)
      mutator.adjustEntityValue(entity, 3, { name: "fast-inserter" })
      mutator.setEntityExcludedFromBlueprints(entity, 3, true)
      observer.onEntityChanged.clear()

      mutator.setStagedData(entity, { name: "transport-belt" }, { 4: { name: "fast-transport-belt" } }, nil)
      expect(entity.firstValue).toEqual({ name: "transport-belt" })
      expect(entity.stageDiffs).toEqual({ 4: { name: "fast-transport-belt", quality: newNilPlaceholder() } })
      expect(entity.isExcludedFromBlueprints(3)).toBe(false)
      expect(observer.onEntityChanged).toHaveBeenCalledTimes(1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 2)
    })

    test("normalizes the new staged data", () => {
      const entity = makeEntity(0, 2)
      mutator.addEntity(entity)
      mutator.setEntityLastStage(entity, 4)
      mutator.setStagedData(
        entity,
        { name: "inserter" },
        { 2: { name: "fast-inserter" }, 3: { name: "fast-inserter" }, 5: { name: "bulk-inserter" } },
        { excludedFromBlueprints: { 1: true, 4: true, 5: true } },
      )
      expect(entity.firstValue).toEqual({ name: "fast-inserter" })
      expect(entity.stageDiffs).toBeNil()
      expect(entity.getPropertyAllStages("excludedFromBlueprints")).toEqual({ 4: true })
    })
  })

  describe("addWireConnection()", () => {
    test("fires onWiresChanged for both entities", () => {
      const entity1 = makeEntity(0)
      const entity2 = makeEntity(1)
      mutator.addEntity(entity1)
      mutator.addEntity(entity2)
      observer.onWiresChanged.clear()
      const connection = makeWireConnection(entity1, entity2)
      mutator.addWireConnection(connection)
      expect(observer.onWiresChanged).toHaveBeenCalledWith(entity1)
      expect(observer.onWiresChanged).toHaveBeenCalledWith(entity2)
    })
  })

  describe("removeWireConnection()", () => {
    test("fires onWiresChanged for both entities", () => {
      const entity1 = makeEntity(0)
      const entity2 = makeEntity(1)
      mutator.addEntity(entity1)
      mutator.addEntity(entity2)
      const connection = makeWireConnection(entity1, entity2)
      mutator.addWireConnection(connection)
      observer.onWiresChanged.clear()
      mutator.removeWireConnection(connection)
      expect(observer.onWiresChanged).toHaveBeenCalledWith(entity1)
      expect(observer.onWiresChanged).toHaveBeenCalledWith(entity2)
    })
  })

  describe("setUndergroundBeltType()", () => {
    test("fires onEntityChanged", () => {
      const entity: UndergroundBeltProjectEntity = newProjectEntity(
        { name: "underground-belt", type: "input" },
        { x: 0, y: 0 },
        0,
        1,
      )
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      mutator.setTypeProperty(entity, "output")
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, entity.firstStage)
    })
  })

  describe("discardStage()", () => {
    test("notifies of deleted and changed entities, and changed tiles", () => {
      const unchanged = makeEntity(0, 1)
      const deleted = makeEntity(1, 3)
      const changed = makeEntity(2, 1)
      for (const entity of [unchanged, deleted, changed]) mutator.addEntity(entity)
      mutator.adjustEntityValue(changed, 3, { name: "inserter", override_stack_size: 2 } as never)
      mutator.setTileAtStage({ x: 5, y: 6 }, 3, "concrete")
      mutator.setTileAtStage({ x: 7, y: 6 }, 2, "concrete")
      observer.onEntityChanged.clear()
      observer.onTileChanged.clear()

      mutator.discardStage(3)
      expect(observer.onEntityDeleted).toHaveBeenCalledTimes(1)
      expect(observer.onEntityDeleted.lastCall![0]).toBe(deleted)
      expect(observer.onEntityChanged).toHaveBeenCalledTimes(1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(changed, 3)
      expect(observer.onTileChanged).toHaveBeenCalledTimes(1)
      expect(observer.onTileChanged).toHaveBeenCalledWith({ x: 5, y: 6 }, 3)
    })
  })

  describe("setTileAtStage()", () => {
    test("notifies, and removes the tile once it is empty", () => {
      const position = { x: 5, y: 6 }
      mutator.setTileAtStage(position, 2, "concrete")
      expect(observer.onTileChanged).toHaveBeenCalledWith(position, 2)
      expect(content.tiles.get(5, 6)!.getTileAtStage(3)).toBe("concrete")

      mutator.setTileAtStage(position, 2, nil)
      expect(observer.onTileChanged).toHaveBeenCalledTimes(2)
      expect(content.tiles.get(5, 6)).toBeNil()
    })
    test("does nothing when removing a tile that does not exist", () => {
      mutator.setTileAtStage({ x: 5, y: 6 }, 2, nil)
      expect(observer.onTileChanged).not.toHaveBeenCalled()
    })
  })

  describe("insertStage()", () => {
    test("does not fire any observer notification", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityAdded.clear()
      mutator.insertStage(2)
      expect(observer.onEntityAdded).not.toHaveBeenCalled()
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
      expect(observer.onEntityDeleted).not.toHaveBeenCalled()
    })
  })

  describe("wire connections", () => {
    let entity1: ProjectEntity
    let entity2: ProjectEntity
    before_each(() => {
      entity1 = makeEntity(1)
      entity2 = makeEntity(2)
      mutator.addEntity(entity1)
      mutator.addEntity(entity2)
    })

    function assertOnlyConnection(expected: ProjectWireConnection): void {
      const { fromEntity, toEntity } = expected
      const connections = fromEntity.wireConnections!.get(toEntity)!
      expect(table_size(connections)).toBe(1)
      const connection = first(connections)!
      expect(wireConnectionEquals(connection, expected)).toBe(true)
      expect(toEntity.wireConnections!.get(fromEntity)).toEqual(newLuaSet(connection))
    }

    test("wireConnections is initially empty", () => {
      expect(entity1.wireConnections).toBeNil()
    })

    test("addWireConnection() shows up in wireConnections", () => {
      const connection = makeWireConnection(entity1, entity2)
      mutator.addWireConnection(connection)
      expect(entity1.wireConnections!.get(entity2)).toEqual(newLuaSet(connection))
      expect(entity2.wireConnections!.get(entity1)).toEqual(newLuaSet(connection))
      const connection2 = makeWireConnection(entity1, entity2, defines.wire_connector_id.circuit_green)
      mutator.addWireConnection(connection2)
      expect(entity1.wireConnections!.get(entity2)).toEqual(newLuaSet(connection, connection2))
      expect(entity2.wireConnections!.get(entity1)).toEqual(newLuaSet(connection, connection2))
    })

    test("does not add if identical connection is already present", () => {
      const connection = makeWireConnection(entity1, entity2)
      const connection2 = makeWireConnection(entity2, entity1)
      mutator.addWireConnection(connection)
      mutator.addWireConnection(connection2)
      expect(entity1.wireConnections!.get(entity2)).toEqual(newLuaSet(connection))
      expect(entity2.wireConnections!.get(entity1)).toEqual(newLuaSet(connection))
    })

    test("removeWireConnection() removes connection", () => {
      const connection = makeWireConnection(entity1, entity2)
      mutator.addWireConnection(connection)
      mutator.removeWireConnection(connection)

      expect(entity1.wireConnections).toBeNil()
      expect(entity2.wireConnections).toBeNil()
    })

    test("deleting entity moves its connections from both ends to the record", () => {
      mutator.addWireConnection(makeWireConnection(entity1, entity2))
      const record = mutator.deleteEntity(entity1)!
      expect(entity1.wireConnections).toBeNil()
      expect(entity2.wireConnections).toBeNil()
      const connectorId = defines.wire_connector_id.circuit_red
      expect(record.wires).toEqual([[connectorId, entity2.id, connectorId]])
    })

    test("adding back a deleted entity restores connections", () => {
      const connection = makeWireConnection(entity1, entity2)
      mutator.addWireConnection(connection)
      expect(mutator.undo(mutator.deleteEntity(entity1)!)).toBe(true)
      assertOnlyConnection(connection)

      const record1 = mutator.deleteEntity(entity1)!
      const record2 = mutator.deleteEntity(entity2)!
      expect(mutator.undo(record2)).toBe(true)
      expect(mutator.undo(record1)).toBe(true)
      assertOnlyConnection(connection)
    })

    test("restores each connector on its own end", () => {
      const connection: ProjectWireConnection = {
        fromEntity: entity1,
        toEntity: entity2,
        fromId: defines.wire_connector_id.combinator_output_red,
        toId: defines.wire_connector_id.circuit_red,
      }
      mutator.addWireConnection(connection)
      mutator.undo(mutator.deleteEntity(entity2)!)
      assertOnlyConnection(connection)
    })

    test("restores a connection between two connectors of one entity", () => {
      const connection: ProjectWireConnection = {
        fromEntity: entity1,
        toEntity: entity1,
        fromId: defines.wire_connector_id.combinator_input_red,
        toId: defines.wire_connector_id.combinator_output_red,
      }
      mutator.addWireConnection(connection)
      const record = mutator.deleteEntity(entity1)!
      expect(entity1.wireConnections).toBeNil()
      expect(record.wires).toHaveLength(1)

      mutator.undo(record)
      assertOnlyConnection(connection)
    })

    test("does not restore connection to deleted entity", () => {
      const connection = makeWireConnection(entity1, entity2)
      mutator.addWireConnection(connection)
      const record = mutator.deleteEntity(entity1)!
      mutator.deleteEntity(entity2)
      expect(mutator.undo(record)).toBe(true)
      expect(content.hasEntity(entity1)).toBe(true)
      expect(entity1.wireConnections).toBeNil()
      expect(entity2.wireConnections).toBeNil()
    })
  })
})
