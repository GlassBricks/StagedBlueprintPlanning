import expect, { mock } from "tstl-expect"
import { ContentMutator, ContentObserver, StageMoveResult } from "../../../project/content/ContentMutator"
import { _assertCorrect, InternalProjectContent, newProjectContent } from "../../../project/content/ProjectContent"
import {
  newProjectEntity,
  ProjectEntity,
  StageNumber,
  UndergroundBeltProjectEntity,
} from "../../../project/content/ProjectEntity"
import { ProjectWireConnection } from "../../../project/content/wire-connection"
import { newNilPlaceholder } from "../../../utils/diff-value"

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

function makeWireConnection(from: ProjectEntity, to: ProjectEntity): ProjectWireConnection {
  return {
    fromEntity: from,
    toEntity: to,
    fromId: defines.wire_connector_id.circuit_red,
    toId: defines.wire_connector_id.circuit_red,
  }
}

let content: InternalProjectContent
let mutator: ContentMutator
let observer: mock.MockedObject<ContentObserver>

before_each(() => {
  content = newProjectContent()
  observer = createMockObserver()
  mutator = new ContentMutator(content, observer)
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
      expect(() => mutator.addEntity(entity)).toThrow("in use")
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

  describe("changeEntityPosition()", () => {
    test("fires onEntityChanged with firstStage", () => {
      const entity = makeEntity(0, 3)
      mutator.addEntity(entity)
      mutator.changeEntityPosition(entity, { x: 5, y: 5 })
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 3)
    })

    test("does not fire when position unchanged", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      mutator.changeEntityPosition(entity, { x: 0, y: 0 })
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("setEntityDirection()", () => {
    test("fires onEntityChanged", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      mutator.setEntityDirection(entity, defines.direction.east)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, entity.firstStage)
    })
  })

  describe("setEntityFirstStage()", () => {
    test("fires onEntityChanged with min of old and new stage", () => {
      const entity = makeEntity(0, 3)
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      mutator.setEntityFirstStage(entity, 1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("fires with old stage when moving up", () => {
      const entity = makeEntity(0, 1)
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      mutator.setEntityFirstStage(entity, 3)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })
  })

  describe("setEntityLastStage()", () => {
    test("fires onEntityLastStageChanged with old last stage", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      mutator.setEntityLastStage(entity, 5)
      expect(observer.onEntityLastStageChanged).toHaveBeenCalledWith(entity, nil)
    })

    test("preserves old last stage value", () => {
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

  describe("adjustEntityValue()", () => {
    test("fires onEntityChanged when value changes", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = mutator.adjustEntityValue(entity, 1, { name: "transport-belt" })
      expect(changed).toBe(true)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("does not fire when value unchanged", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = mutator.adjustEntityValue(entity, 1, { name: "inserter" })
      expect(changed).toBe(false)
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("setEntityProp()", () => {
    test("fires onEntityChanged when prop changes", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = mutator.setEntityProp(entity, 1, "name", "transport-belt")
      expect(changed).toBe(true)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("does not fire when prop unchanged", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = mutator.setEntityProp(entity, 1, "name", "inserter")
      expect(changed).toBe(false)
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("applyEntityUpgrade()", () => {
    test("fires onEntityChanged when upgrade applied", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = mutator.applyEntityUpgrade(entity, 1, { name: "fast-inserter" })
      expect(changed).toBe(true)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("does not fire when upgrade is same", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = mutator.applyEntityUpgrade(entity, 1, { name: "inserter" })
      expect(changed).toBe(false)
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("resetEntityValue()", () => {
    test("fires onEntityChanged when reset removes diff", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      mutator.adjustEntityValue(entity, 2, { name: "transport-belt" })
      observer.onEntityChanged.clear()
      const changed = mutator.resetEntityValue(entity, 2)
      expect(changed).toBe(true)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 2)
    })

    test("does not fire when no diff to reset", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = mutator.resetEntityValue(entity, 2)
      expect(changed).toBe(false)
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("resetEntityProp()", () => {
    test("fires onEntityChanged when prop reset removes diff", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      mutator.setEntityProp(entity, 2, "name", "transport-belt")
      observer.onEntityChanged.clear()
      const changed = mutator.resetEntityProp(entity, 2, "name")
      expect(changed).toBe(true)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 2)
    })

    test("does not fire when no diff to reset", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = mutator.resetEntityProp(entity, 2, "name")
      expect(changed).toBe(false)
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("moveEntityValueDown()", () => {
    test("fires onEntityChanged with returned stage", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      mutator.adjustEntityValue(entity, 2, { name: "transport-belt" })
      observer.onEntityChanged.clear()
      const result = mutator.moveEntityValueDown(entity, 2)
      expect(result).toBe(1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("does not fire when no diff to move", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      const result = mutator.moveEntityValueDown(entity, 2)
      expect(result).toBeNil()
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
    })
  })

  describe("moveEntityPropDown()", () => {
    test("fires onEntityChanged with returned stage", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      mutator.setEntityProp(entity, 2, "name", "transport-belt")
      observer.onEntityChanged.clear()
      const result = mutator.moveEntityPropDown(entity, 2, "name")
      expect(result).toBe(1)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("does not fire when no diff to move", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      const result = mutator.moveEntityPropDown(entity, 2, "name")
      expect(result).toBeNil()
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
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

  describe("setEntityUnstagedValue()", () => {
    test("fires onEntityChanged when value set", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      const changed = mutator.setEntityUnstagedValue(entity, 1, { _forTest: "bar" })
      expect(changed).toBe(true)
      expect(observer.onEntityChanged).toHaveBeenCalledWith(entity, 1)
    })

    test("does not fire when unchanged", () => {
      const entity = makeEntity()
      mutator.addEntity(entity)
      mutator.setEntityUnstagedValue(entity, 1, { _forTest: "bar" })
      observer.onEntityChanged.clear()
      const changed = mutator.setEntityUnstagedValue(entity, 1, { _forTest: "bar" })
      expect(changed).toBe(false)
      expect(observer.onEntityChanged).not.toHaveBeenCalled()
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

  describe("setInserterPositions()", () => {
    test("fires onEntityChanged", () => {
      const entity = newProjectEntity({ name: "inserter" }, { x: 0, y: 0 }, 0, 1)
      mutator.addEntity(entity)
      observer.onEntityChanged.clear()
      mutator.setInserterPositions(entity, { x: 1, y: 0 }, { x: -1, y: 0 })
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

  describe("without an observer", () => {
    test("changes the content, and notifies nobody", () => {
      const entity = makeEntity()
      new ContentMutator(content, nil).addEntity(entity)
      expect(content.hasEntity(entity)).toBe(true)
      expect(observer.onEntityAdded).not.toHaveBeenCalled()
    })
  })
})
