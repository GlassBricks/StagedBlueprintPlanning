import expect, { mock } from "tstl-expect"
import {
  _assertCorrect,
  ContentObserver,
  MutableProjectContent,
  newProjectContent,
  StageMoveResult,
} from "../../entity/ProjectContent"
import { newProjectEntity, ProjectEntity, StageNumber, UndergroundBeltProjectEntity } from "../../entity/ProjectEntity"
import { ProjectWireConnection } from "../../entity/wire-connection"

function createMockObserver(): mock.MockedObject<ContentObserver> {
  return mock.all<ContentObserver>(
    {
      onEntityAdded() {},
      onEntityDeleted() {},
      onEntityChanged() {},
      onEntityLastStageChanged() {},
      onWiresChanged() {},
      onStageDiscarded() {},
    },
    true,
  )
}

function makeEntity(x: number = 0, stage: StageNumber = 1): ProjectEntity {
  return newProjectEntity({ name: "inserter" }, { x, y: 0 }, 0, stage)
}

function makeWireConnection(from: ProjectEntity, to: ProjectEntity): ProjectWireConnection {
  return {
    fromEntity: from,
    toEntity: to,
    fromId: defines.wire_connector_id.circuit_red,
    toId: defines.wire_connector_id.circuit_red,
  }
}

let content: MutableProjectContent
let observer: mock.MockedObject<ContentObserver>

before_each(() => {
  content = newProjectContent()
  observer = createMockObserver()
  content.setObserver(observer)
})
after_each(() => {
  _assertCorrect(content)
})

describe("MutableProjectContent mutations", () => {
  describe("addEntity()", () => {
    test("fires onEntityAdded", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      expect(observer.onEntityAdded).toHaveBeenCalledWith(entity)
    })

    test("does not fire if entity already added", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityAdded.clear()
      content.addEntity(entity)
      expect(observer.onEntityAdded).not.toHaveBeenCalled()
    })
  })

  describe("deleteEntity()", () => {
    test("fires onEntityDeleted", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      content.deleteEntity(entity)
      expect(observer.onEntityDeleted).toHaveBeenCalledWith(entity)
    })

    test("does not fire if entity not in content", () => {
      const entity = makeEntity()
      content.deleteEntity(entity)
      expect(observer.onEntityDeleted).not.toHaveBeenCalled()
    })
  })

  describe("changeEntityPosition()", () => {
    test("fires onEntityChanged with firstStage", () => {
      const entity = makeEntity(0, 3)
      content.addEntity(entity)
      content.changeEntityPosition(entity, { x: 5, y: 5 })
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 3)
    })

    test("does not fire when position unchanged", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      content.changeEntityPosition(entity, { x: 0, y: 0 })
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("setEntityDirection()", () => {
    test("fires onEntityChanged", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      content.setEntityDirection(entity, defines.direction.east)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, entity.firstStage)
    })
  })

  describe("setEntityFirstStage()", () => {
    test("fires onEntityChanged with min of old and new stage", () => {
      const entity = makeEntity(0, 3)
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      content.setEntityFirstStage(entity, 1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("fires with old stage when moving up", () => {
      const entity = makeEntity(0, 1)
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      content.setEntityFirstStage(entity, 3)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })
  })

  describe("setEntityLastStage()", () => {
    test("fires onEntityLastStageChanged with old last stage", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      content.setEntityLastStage(entity, 5)
      expect(observer.onEntityLastStageChanged).toHaveBeenCalledWith(entity, nil)
    })

    test("preserves old last stage value", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      content.setEntityLastStage(entity, 5)
      observer.onEntityLastStageChanged.clear()
      content.setEntityLastStage(entity, 3)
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
      content.addEntity(entity)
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
      expectNotMoved(entity, () => content.setEntityFirstStage(entity, stage)[0], expected)
    }
    function expectLastStageNotMoved(entity: ProjectEntity, stage: StageNumber | nil, expected: StageMoveResult): void {
      expectNotMoved(entity, () => content.setEntityLastStage(entity, stage)[0], expected)
    }

    test("moving to the same stage changes nothing", () => {
      const entity = addEntity("inserter", 2, 4)
      expectFirstStageNotMoved(entity, 2, StageMoveResult.NoChange)
      expectLastStageNotMoved(entity, 4, StageMoveResult.NoChange)
    })

    test("the first stage can move to the last stage, but not past it", () => {
      const entity = addEntity("inserter", 2, 4)
      expectFirstStageNotMoved(entity, 5, StageMoveResult.CannotMovePastLastStage)
      expect(content.setEntityFirstStage(entity, 4)[0]).toBe(StageMoveResult.Updated)
      expect(entity.firstStage).toBe(4)
    })

    test("the last stage can move to the first stage, but not before it", () => {
      const entity = addEntity("inserter", 2, 4)
      expectLastStageNotMoved(entity, 1, StageMoveResult.CannotMoveBeforeFirstStage)
      expect(content.setEntityLastStage(entity, 2)[0]).toBe(StageMoveResult.Updated)
      expect(entity.lastStage).toBe(2)
    })

    test("the first stage can move down to another entity, but not over it", () => {
      addEntity("inserter", 1, 2)
      const entity = addEntity("fast-inserter", 5)
      expectFirstStageNotMoved(entity, 2, StageMoveResult.IntersectsAnotherEntity)
      expectFirstStageNotMoved(entity, 1, StageMoveResult.IntersectsAnotherEntity)
      expect(content.setEntityFirstStage(entity, 3)[0]).toBe(StageMoveResult.Updated)
      expect(entity.firstStage).toBe(3)
    })

    test("the last stage can move up to another entity, but not over it", () => {
      const entity = addEntity("inserter", 1, 2)
      addEntity("fast-inserter", 5)
      expectLastStageNotMoved(entity, 5, StageMoveResult.IntersectsAnotherEntity)
      expectLastStageNotMoved(entity, nil, StageMoveResult.IntersectsAnotherEntity)
      expect(content.setEntityLastStage(entity, 4)[0]).toBe(StageMoveResult.Updated)
      expect(entity.lastStage).toBe(4)
    })

    test("a crossing rail is not in the way", () => {
      const rail = addEntity("straight-rail", 1, 2, defines.direction.north)
      const crossing = addEntity("straight-rail", 3, nil, defines.direction.east)
      expect(content.setEntityFirstStage(crossing, 1)[0]).toBe(StageMoveResult.Updated)
      expect(content.setEntityLastStage(rail, nil)[0]).toBe(StageMoveResult.Updated)
    })

    test("a persistent entity stays in every stage", () => {
      const hub = addEntity("space-platform-hub", 1)
      expectFirstStageNotMoved(hub, 2, StageMoveResult.EntityIsPersistent)
      expectLastStageNotMoved(hub, 2, StageMoveResult.EntityIsPersistent)
    })

    test("a vehicle's last stage only moves with its first stage", () => {
      const car = addEntity("car", 2)
      expectLastStageNotMoved(car, 3, StageMoveResult.NoChange)
      expect(content.setEntityFirstStage(car, 4)[0]).toBe(StageMoveResult.Updated)
      expect(car.firstStage).toBe(4)
      expect(car.lastStage).toBe(4)
    })
  })

  describe("adjustEntityValue()", () => {
    test("fires onEntityChanged when value changes", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = content.adjustEntityValue(entity, 1, { name: "transport-belt" })
      expect(changed).toBe(true)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("does not fire when value unchanged", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = content.adjustEntityValue(entity, 1, { name: "inserter" })
      expect(changed).toBe(false)
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("setEntityProp()", () => {
    test("fires onEntityChanged when prop changes", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = content.setEntityProp(entity, 1, "name", "transport-belt")
      expect(changed).toBe(true)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("does not fire when prop unchanged", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = content.setEntityProp(entity, 1, "name", "inserter")
      expect(changed).toBe(false)
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("applyEntityUpgrade()", () => {
    test("fires onEntityChanged when upgrade applied", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = content.applyEntityUpgrade(entity, 1, { name: "fast-inserter" })
      expect(changed).toBe(true)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("does not fire when upgrade is same", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = content.applyEntityUpgrade(entity, 1, { name: "inserter" })
      expect(changed).toBe(false)
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("resetEntityValue()", () => {
    test("fires onEntityChanged when reset removes diff", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      content.adjustEntityValue(entity, 2, { name: "transport-belt" })
      observer.onEntityChanged.clear()
      const changed = content.resetEntityValue(entity, 2)
      expect(changed).toBe(true)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 2)
    })

    test("does not fire when no diff to reset", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = content.resetEntityValue(entity, 2)
      expect(changed).toBe(false)
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("resetEntityProp()", () => {
    test("fires onEntityChanged when prop reset removes diff", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      content.setEntityProp(entity, 2, "name", "transport-belt")
      observer.onEntityChanged.clear()
      const changed = content.resetEntityProp(entity, 2, "name")
      expect(changed).toBe(true)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 2)
    })

    test("does not fire when no diff to reset", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = content.resetEntityProp(entity, 2, "name")
      expect(changed).toBe(false)
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("moveEntityValueDown()", () => {
    test("fires onEntityChanged with returned stage", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      content.adjustEntityValue(entity, 2, { name: "transport-belt" })
      observer.onEntityChanged.clear()
      const result = content.moveEntityValueDown(entity, 2)
      expect(result).toBe(1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("does not fire when no diff to move", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      const result = content.moveEntityValueDown(entity, 2)
      expect(result).toBeNil()
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("moveEntityPropDown()", () => {
    test("fires onEntityChanged with returned stage", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      content.setEntityProp(entity, 2, "name", "transport-belt")
      observer.onEntityChanged.clear()
      const result = content.moveEntityPropDown(entity, 2, "name")
      expect(result).toBe(1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("does not fire when no diff to move", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      const result = content.moveEntityPropDown(entity, 2, "name")
      expect(result).toBeNil()
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("setStagedData()", () => {
    test("replaces all staged data, and fires onEntityChanged once", () => {
      const entity = makeEntity(0, 2)
      content.addEntity(entity)
      content.adjustEntityValue(entity, 3, { name: "fast-inserter" })
      content.setEntityExcludedFromBlueprints(entity, 3, true)
      observer.onEntityChanged.clear()

      content.setStagedData(entity, { name: "transport-belt" }, { 4: { name: "fast-transport-belt" } }, nil)
      expect(entity.firstValue).toEqual({ name: "transport-belt" })
      expect(entity.stageDiffs).toEqual({ 4: { name: "fast-transport-belt" } })
      expect(entity.isExcludedFromBlueprints(3)).toBe(false)
      expect(observer.onEntityChanged).toHaveBeenCalledTimes(1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 2)
    })

    test("cleans up the new staged data", () => {
      const entity = makeEntity(0, 2)
      content.addEntity(entity)
      content.setEntityLastStage(entity, 4)
      content.setStagedData(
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

  describe("setEntityUnstagedValue()", () => {
    test("fires onEntityChanged when value set", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = content.setEntityUnstagedValue(entity, 1, { _forTest: "bar" })
      expect(changed).toBe(true)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("does not fire when unchanged", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      content.setEntityUnstagedValue(entity, 1, { _forTest: "bar" })
      observer.onEntityChanged.clear()
      const changed = content.setEntityUnstagedValue(entity, 1, { _forTest: "bar" })
      expect(changed).toBe(false)
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("clearEntityUnstagedValues()", () => {
    test("fires onEntityChanged", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      content.clearEntityUnstagedValues(entity)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, entity.firstStage)
    })
  })

  describe("addWireConnection()", () => {
    test("fires onWiresChanged for both entities", () => {
      const entity1 = makeEntity(0)
      const entity2 = makeEntity(1)
      content.addEntity(entity1)
      content.addEntity(entity2)
      observer.onWiresChanged.clear()
      const connection = makeWireConnection(entity1, entity2)
      content.addWireConnection(connection)
      expect(observer.onWiresChanged).toHaveBeenCalledWith(entity1)
      expect(observer.onWiresChanged).toHaveBeenCalledWith(entity2)
    })
  })

  describe("removeWireConnection()", () => {
    test("fires onWiresChanged for both entities", () => {
      const entity1 = makeEntity(0)
      const entity2 = makeEntity(1)
      content.addEntity(entity1)
      content.addEntity(entity2)
      const connection = makeWireConnection(entity1, entity2)
      content.addWireConnection(connection)
      observer.onWiresChanged.clear()
      content.removeWireConnection(connection)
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
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      content.setTypeProperty(entity, "output")
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, entity.firstStage)
    })
  })

  describe("batch()", () => {
    test("coalesces multiple onEntityChanged to single call with min fromStage", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      content.batch(() => {
        content.adjustEntityValue(entity, 3, { name: "transport-belt" })
        content.adjustEntityValue(entity, 1, { name: "fast-transport-belt" })
      })
      expect(observer.onEntityChanged).toHaveBeenCalledTimes(1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("defers and coalesces onEntityLastStageChanged", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityLastStageChanged.clear()
      content.batch(() => {
        content.setEntityLastStage(entity, 5)
        content.setEntityLastStage(entity, 3)
      })
      expect(observer.onEntityLastStageChanged).toHaveBeenCalledTimes(1)
      expect(observer.onEntityLastStageChanged).toHaveBeenCalledWith(entity, nil)
    })

    test("defers and coalesces onWiresChanged", () => {
      const entity1 = makeEntity(0)
      const entity2 = makeEntity(1)
      content.addEntity(entity1)
      content.addEntity(entity2)
      const connection = makeWireConnection(entity1, entity2)
      observer.onWiresChanged.clear()
      content.batch(() => {
        content.addWireConnection(connection)
      })
      expect(observer.onWiresChanged).toHaveBeenCalledTimes(2)
      expect(observer.onWiresChanged).toHaveBeenCalledWith(entity1)
      expect(observer.onWiresChanged).toHaveBeenCalledWith(entity2)
    })

    test("nested batch does not flush until outer completes", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      content.batch(() => {
        content.adjustEntityValue(entity, 2, { name: "transport-belt" })
        content.batch(() => {
          content.adjustEntityValue(entity, 1, { name: "fast-transport-belt" })
        })
        expect(observer.onEntityChanged).not.toHaveBeenCalled()
      })
      expect(observer.onEntityChanged).toHaveBeenCalledTimes(1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("batch with no mutations fires no observer calls", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      observer.onEntityLastStageChanged.clear()
      observer.onWiresChanged.clear()
      content.batch(() => {})
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
      expect(observer.onEntityLastStageChanged).not.toHaveBeenCalled()
      expect(observer.onWiresChanged).not.toHaveBeenCalled()
    })

    test("batch with multiple entities fires one notification per entity", () => {
      const entity1 = makeEntity(0)
      const entity2 = makeEntity(1)
      content.addEntity(entity1)
      content.addEntity(entity2)
      observer.onEntityChanged.clear()
      content.batch(() => {
        content.adjustEntityValue(entity1, 1, { name: "transport-belt" })
        content.adjustEntityValue(entity2, 1, { name: "transport-belt" })
      })
      expect(observer.onEntityChanged).toHaveBeenCalledTimes(2)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity1, 1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity2, 1)
    })

    test("direction and type change via batch fires single notification", () => {
      const entity: UndergroundBeltProjectEntity = newProjectEntity(
        { name: "underground-belt", type: "input" },
        { x: 0, y: 0 },
        0,
        1,
      )
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      content.batch(() => {
        content.setEntityDirection(entity, defines.direction.west)
        content.setTypeProperty(entity, "output")
      })
      expect(entity.direction).toBe(defines.direction.west)
      expect(entity.firstValue.type).toBe("output")
      expect(observer.onEntityChanged).toHaveBeenCalledTimes(1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, entity.firstStage)
    })
  })

  describe("beginBatch() / endBatch()", () => {
    test("coalesces notifications same as batch(fn)", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      content.beginBatch()
      content.adjustEntityValue(entity, 3, { name: "transport-belt" })
      content.adjustEntityValue(entity, 1, { name: "fast-transport-belt" })
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
      content.endBatch()
      expect(observer.onEntityChanged).toHaveBeenCalledTimes(1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("batch(fn) nests inside beginBatch/endBatch", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      content.beginBatch()
      content.adjustEntityValue(entity, 3, { name: "transport-belt" })
      content.batch(() => {
        content.adjustEntityValue(entity, 1, { name: "fast-transport-belt" })
      })
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
      content.endBatch()
      expect(observer.onEntityChanged).toHaveBeenCalledTimes(1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("endBatch without beginBatch asserts", () => {
      expect(() => content.endBatch()).toError()
    })
  })

  describe("setInserterPositions()", () => {
    test("fires onEntityChanged", () => {
      const entity = newProjectEntity({ name: "inserter" }, { x: 0, y: 0 }, 0, 1)
      content.addEntity(entity)
      observer.onEntityChanged.clear()
      content.setInserterPositions(entity, { x: 1, y: 0 }, { x: -1, y: 0 })
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, entity.firstStage)
    })
  })

  describe("discardStage()", () => {
    test("fires onStageDiscarded with deleted/updated/tiles", () => {
      const entity1 = makeEntity(0, 1)
      const entity2 = makeEntity(1, 3)
      content.addEntity(entity1)
      content.addEntity(entity2)
      content.discardStage(3)
      expect(observer.onStageDiscarded).toHaveBeenCalled()
      const call = observer.onStageDiscarded.lastCall!
      expect(call[0]).toBe(3)
      const deleted = call[1]
      expect(deleted).toHaveLength(1)
      expect(deleted[0]).toBe(entity2)
    })
  })

  describe("insertStage()", () => {
    test("does not fire any observer notification", () => {
      const entity = makeEntity()
      content.addEntity(entity)
      observer.onEntityAdded.clear()
      content.insertStage(2)
      expect(observer.onEntityAdded).not.toHaveBeenCalled()
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
      expect(observer.onStageDiscarded).not.toHaveBeenCalled()
    })
  })

  describe("setObserver()", () => {
    test("no notifications when observer is nil", () => {
      content.setObserver(nil)
      const entity = makeEntity()
      content.addEntity(entity)
      expect(observer.onEntityAdded).not.toHaveBeenCalled()
    })
  })
})
