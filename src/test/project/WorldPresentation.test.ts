// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BlueprintInsertPlan, EventData, LuaEntity, LuaSurface } from "factorio:runtime"
import expect from "tstl-expect"
import { Prototypes } from "../../constants"
import { Entity, UndergroundBeltEntity } from "../../entity/Entity"
import { MutableProjectContent } from "../../entity/ProjectContent"
import { newProjectEntity, ProjectEntity, StageNumber } from "../../entity/ProjectEntity"
import { createEntity, createPreviewEntity, forceFlipUnderground, saveEntity } from "../../entity/save-load"
import { findUndergroundPair } from "../../entity/underground-belt"
import { Events } from "../../lib"
import { BBox, Pos } from "../../lib/geometry"
import { HighlightTypes } from "../../project/EntityHighlights"
import { _deleteAllProjects, createProject } from "../../project/Project"
import { _setWorldUpdatesBlocked, WorldPresentation } from "../../project/WorldPresentation"
import { createProjectTile } from "../../tiles/ProjectTile"
import { createRollingStock } from "../entity/createRollingStock"
import { moduleInsertPlan, simpleInsertPlan } from "../entity/entity-util"
import { doModuleMock, moduleMock } from "../module-mock"
import { createMockProject, MockProject, setupTestSurfaces } from "./Project-mock"

interface TestEntity extends Entity {
  name: "inserter" | "fast-inserter" | "assembling-machine-3"
  override_stack_size?: number
  recipe?: string
  items?: BlueprintInsertPlan[]
}
let project: MockProject
let entity: ProjectEntity<TestEntity>

import _wireHandler = require("../../entity/wires")

const wireUpdater = moduleMock(_wireHandler, true)

const origPos = { x: 0.5, y: 0.5 }
const origDir = defines.direction.east
const surfaces: LuaSurface[] = setupTestSurfaces(4)

function wp(): WorldPresentation {
  return project.worldPresentation
}

before_each(() => {
  project = createMockProject(surfaces)
  entity = newProjectEntity(
    {
      name: "inserter",
      override_stack_size: 1,
    },
    origPos,
    origDir,
    1,
  )
})

const excludeFromFind: string[] = ["highlight-box"]

function findPreviewEntity(i: StageNumber) {
  return surfaces[i - 1].find_entities_filtered({
    type: ["simple-entity-with-owner", "rail-remnants"],
    limit: 1,
  })[0]
}
function findMainEntity(i: StageNumber) {
  return surfaces[i - 1].find_entities_filtered({
    type: ["simple-entity-with-owner", "rail-remnants", ...excludeFromFind],
    invert: true,
    limit: 1,
  })[0]
}
function findAnyEntity(i: StageNumber): LuaEntity | nil {
  return surfaces[i - 1].find_entities_filtered({
    type: excludeFromFind,
    invert: true,
    limit: 1,
  })[0]
}

function assertNothingPresent(i: StageNumber): void {
  if (i <= 0 || i > surfaces.length) return
  expect(findAnyEntity(i)).toBeNil()
  expect(wp().getWorldOrPreviewEntity(entity, i)).toBeNil()
}
function assertHasPreview(i: StageNumber): void {
  expect(findMainEntity(i)).toBeNil()
  expect(findPreviewEntity(i)).toBeAny().and.toEqual(wp().getWorldOrPreviewEntity(entity, i))
}

function assertEntityCorrect(i: StageNumber): LuaEntity {
  const worldEntity = expect(findMainEntity(i)).toBeAny().getValue()
  const [value] = saveEntity(worldEntity)
  const valueAtStage = entity.getValueAtStage(i)
  expect(valueAtStage).toEqual(value)
  expect(entity.direction).toBe(worldEntity.direction)
  return worldEntity
}

describe("updateWorldEntities()", () => {
  describe.each([false, true])("with entity changes %s", (withChanges) => {
    if (withChanges) {
      before_each(() => {
        const mut = entity._asMut()
        mut._applyDiffAtStage(entity.firstStage, { override_stack_size: 2 })
        mut._applyDiffAtStage(3, { override_stack_size: 1 })
      })
    }
    test.each([1, 2, 3, 4])("can create one entity at stage %d", (stage) => {
      wp().refreshEntity(entity, stage)
      assertEntityCorrect(stage)
    })
    test("can create all entities", () => {
      wp().updateWorldEntities(entity, 1)
      for (let i = 1; i <= 4; i++) assertEntityCorrect(i)
    })

    test("does not create entities past lastStage", () => {
      entity._asMut().setLastStage(3)
      wp().updateWorldEntities(entity, 1)
      for (let i = 1; i <= 3; i++) assertEntityCorrect(i)
      assertNothingPresent(4)
    })

    test("if first stage passed is past last stage, does nothing", () => {
      entity._asMut().setLastStage(3)
      wp().updateWorldEntities(entity, 4)
      for (let i = 1; i <= 4; i++) assertNothingPresent(i)
    })

    test("can refresh a single entity", () => {
      const replaced = createEntity(
        project.surfaces.getSurface(2)!,
        entity.position,
        entity.direction,
        {
          name: "inserter",
          override_stack_size: 3,
        } as TestEntity,
        nil,
      )!
      wp().replaceWorldOrPreviewEntity(entity, 2, replaced)
      wp().refreshEntity(entity, 2)
      const val = assertEntityCorrect(2)
      expect(replaced).toEqual(val)
    })

    test("attempting to refresh world entity past last stage deletes entity if it exists", () => {
      entity._asMut().setLastStage(3)
      wp().replaceWorldOrPreviewEntity(entity, 4, {} as any)
      wp().refreshEntity(entity, 4)
      assertNothingPresent(4)
    })

    test("replaces deleted entity", () => {
      wp().refreshEntity(entity, 3)
      wp().getWorldEntity(entity, 3)!.destroy()
      assertNothingPresent(3)
      wp().refreshEntity(entity, 3)
      assertEntityCorrect(3)
    })

    test("can upgrade entities", () => {
      wp().refreshEntity(entity, 1)
      entity._asMut()._applyDiffAtStage(1, { name: "fast-inserter" })
      wp().refreshEntity(entity, 1)
      assertEntityCorrect(1)
    })
  })

  test("does nothing if range is empty", () => {
    wp().updateWorldEntities(entity, 5)
    for (let i = 1; i <= 3; i++) assertNothingPresent(i)
  })

  test("creates preview entities in stages below first stage", () => {
    entity._asMut().setFirstStage(3)
    wp().updateWorldEntities(entity, 1)
    assertHasPreview(1)
    assertHasPreview(2)
    assertEntityCorrect(3)
  })

  test("calls wireUpdater", () => {
    wp().updateWorldEntities(entity, 1)
    for (let i = 1; i <= 3; i++)
      expect(wireUpdater.updateWireConnectionsAtStage).toHaveBeenCalledWith(
        project.content,
        entity,
        i,
        expect.anything(),
      )
  })

  function assertDestructible(luaEntity: LuaEntity, value: boolean) {
    expect(luaEntity.minable).toBe(value)
    expect(luaEntity.rotatable).toBe(value)
    expect(luaEntity.destructible).toBe(false)
  }

  test.each([true, false])("entities not in first stage are indestructible, with existing: %s", (withExisting) => {
    entity._asMut().setFirstStage(2)
    if (withExisting) {
      const luaEntity = createEntity(
        project.surfaces.getSurface(3)!,
        entity.position,
        entity.direction,
        {
          name: "inserter",
          override_stack_size: 3,
        } as TestEntity,
        nil,
      )!
      wp().replaceWorldOrPreviewEntity(entity, 3, luaEntity)
    }
    wp().updateWorldEntities(entity, 1)

    assertDestructible(assertEntityCorrect(2), true)
    assertDestructible(assertEntityCorrect(3), false)
    assertDestructible(assertEntityCorrect(4), false)
  })

  test("can handle entity moving up", () => {
    wp().updateWorldEntities(entity, 1)
    entity._asMut().setFirstStage(2)
    wp().updateWorldEntities(entity, 1)

    expect(findMainEntity(1)).toBeNil()
    assertHasPreview(1)
    assertDestructible(assertEntityCorrect(2), true)
    assertDestructible(assertEntityCorrect(3), false)
  })

  test("can rotate entities", () => {
    wp().updateWorldEntities(entity, 1)
    entity._asMut().direction = defines.direction.west
    wp().updateWorldEntities(entity, 1)
    for (let i = 1; i <= 3; i++) assertEntityCorrect(i)
  })

  test("can un-rotate entities", () => {
    wp().updateWorldEntities(entity, 1)
    wp().getWorldEntity(entity, 2)!.direction = defines.direction.west
    wp().refreshEntity(entity, 2)
    for (let i = 1; i <= 3; i++) assertEntityCorrect(i)
  })

  test("updates highlights", () => {
    wp().updateWorldEntities(entity, 1)
    // highlights are updated - verified by integration tests
  })

  test("entity preview in all previous stages if is rolling stock", () => {
    const rollingStock = createRollingStock(surfaces[2 - 1])
    const [value] = saveEntity(rollingStock)
    entity = newProjectEntity(value!, rollingStock.position, rollingStock.direction, 2) as any
    rollingStock.destroy()

    wp().updateWorldEntities(entity, 1)

    assertHasPreview(1)
    const worldEntity = expect(findMainEntity(2)).toBeAny().getValue()
    const [foundValue] = saveEntity(worldEntity)
    expect(foundValue).toEqual(value)
    assertNothingPresent(3)
  })

  test("refreshEntity also builds previews", () => {
    entity._asMut().setFirstStage(2)
    wp().refreshEntity(entity, 1)
    assertHasPreview(1)
  })

  test("can insert modules", () => {
    entity._asMut().setStagedData(
      {
        name: "assembling-machine-3",
        items: [moduleInsertPlan(defines.inventory.crafter_modules, 4, 0, "productivity-module-3")],
      },
      nil,
      nil,
    )

    wp().updateWorldEntities(entity, 2)
    const luaEntity = expect(findMainEntity(2)).toBeAny().getValue()

    expect(luaEntity.get_module_inventory()?.get_item_count("productivity-module-3")).toBe(4)
  })

  test("can insert modules and item requests", () => {
    const mut = entity._asMut()
    mut.setStagedData(
      {
        name: "assembling-machine-3",
        recipe: "iron-gear-wheel",
        items: [moduleInsertPlan(defines.inventory.crafter_modules, 4, 0, "productivity-module-3")],
      },
      nil,
      nil,
    )
    const plateInsertPlan = simpleInsertPlan(defines.inventory.crafter_input, "iron-plate", 0)
    mut.setUnstagedValue(2, {
      items: [plateInsertPlan],
    })

    wp().updateWorldEntities(entity, 2)
    const luaEntity = expect(findMainEntity(2)).toBeAny().getValue()

    expect(luaEntity.get_module_inventory()?.get_item_count("productivity-module-3")).toBe(4)
    expect(luaEntity.item_request_proxy?.insert_plan).toEqual([plateInsertPlan])
  })
})

test("updateWorldEntities recreates entity when position changes", () => {
  project.content.addEntity(entity)
  const oldEntity = findMainEntity(1)
  expect(oldEntity).toBeAny()

  const newPos = { x: 2.5, y: 2.5 }
  project.content.changeEntityPosition(entity, newPos)

  const newEntity = findMainEntity(1)
  expect(newEntity).toBeAny()
  expect(newEntity).not.toBe(oldEntity)
  expect(entity.position).toEqual(newPos)
  expect(oldEntity.valid).toBe(false)
})

describe("onFlush()", () => {
  let content: MutableProjectContent
  before_each(() => {
    content = project.content
  })

  /** Runs once, for the next entity built. */
  let onBuilt: (() => void) | nil
  Events.script_raised_built(() => {
    const action = onBuilt
    onBuilt = nil
    action?.()
  })
  after_each(() => {
    onBuilt = nil
  })

  function transaction(fn: () => void): void {
    project.transactions.transaction(fn)
  }
  function stagesWithUpdatedWires(entity: ProjectEntity): StageNumber[] {
    return wireUpdater.updateWireConnectionsAtStage.calls
      .filter(([, wiredEntity]) => wiredEntity == entity)
      .map(([, , stage]) => stage)
  }
  function stagesWithHighlight(entity: ProjectEntity, type: keyof HighlightTypes): StageNumber[] {
    return [1, 2, 3, 4].filter((stage) => wp().entityStorage.get(entity, type, stage) != nil)
  }
  function setStackSize(stage: StageNumber, value: number): void {
    content.setEntityProp(entity, stage, "override_stack_size", value)
  }
  /** Marks world entities, to tell which stages are updated. */
  function setWorldStackSizes(value: number): void {
    for (const stage of $range(1, 4)) wp().getWorldEntity(entity, stage)!.inserter_stack_size_override = value
  }
  function getWorldStackSizes(): number[] {
    return [1, 2, 3, 4].map((stage) => wp().getWorldEntity(entity, stage)!.inserter_stack_size_override)
  }

  test("deleted: destroys its world objects at the end", () => {
    content.addEntity(entity)
    setStackSize(3, 3)
    expect(stagesWithHighlight(entity, "configChangedHighlight")).toEqual([3])
    transaction(() => {
      content.deleteEntity(entity)
      assertEntityCorrect(1)
    })
    for (const stage of $range(1, 4)) assertNothingPresent(stage)
    expect(stagesWithHighlight(entity, "configChangedHighlight")).toEqual([])
  })

  test("added: builds all stages up to the last at the end, and does not update wires", () => {
    const mut = entity._asMut()
    mut.setFirstStage(2)
    mut.setLastStage(3)
    transaction(() => {
      content.addEntity(entity)
      assertNothingPresent(2)
    })
    assertHasPreview(1)
    assertEntityCorrect(2)
    assertEntityCorrect(3)
    assertNothingPresent(4)
    expect(stagesWithHighlight(entity, "stageDeleteHighlight")).toEqual([3])
    expect(stagesWithUpdatedWires(entity)).toEqual([])
  })

  test("added: shows an error where it can't be built", () => {
    surfaces[3 - 1].create_entity({ name: "stone-wall", position: entity.position })
    content.addEntity(entity)
    expect(wp().hasErrorAt(entity, 3)).toBe(true)
    expect(findPreviewEntity(3)).not.toBeNil()
    expect(stagesWithHighlight(entity, "errorOutline")).toEqual([3])
  })

  test("last stage raised: builds only the new stages, and updates their wires", () => {
    entity._asMut().setLastStage(2)
    content.addEntity(entity)
    wp().getWorldEntity(entity, 1)!.inserter_stack_size_override = 9
    content.setEntityLastStage(entity, 3)
    expect(wp().getWorldEntity(entity, 1)!.inserter_stack_size_override).toBe(9)
    assertEntityCorrect(3)
    assertNothingPresent(4)
    expect(stagesWithUpdatedWires(entity)).toEqual([3])
    expect(stagesWithHighlight(entity, "stageDeleteHighlight")).toEqual([3])
  })

  test.each<[string, StageNumber | nil]>([
    ["4", 4],
    ["none", nil],
  ])("last stage lowered from %s: destroys the stages past it", (_, oldLastStage) => {
    entity._asMut().setLastStage(oldLastStage)
    content.addEntity(entity)
    setWorldStackSizes(9)
    content.setEntityLastStage(entity, 2)
    for (const stage of $range(1, 2)) {
      expect(wp().getWorldEntity(entity, stage)!.inserter_stack_size_override).toBe(9)
    }
    assertNothingPresent(3)
    assertNothingPresent(4)
    expect(stagesWithHighlight(entity, "stageDeleteHighlight")).toEqual([2])
  })

  test("last stage lowered then raised in one transaction: rebuilds only from the old last stage", () => {
    entity._asMut().setLastStage(3)
    content.addEntity(entity)
    const oldEntity = wp().getWorldEntity(entity, 3)!
    transaction(() => {
      content.setEntityLastStage(entity, 2)
      content.setEntityLastStage(entity, nil)
    })
    expect(oldEntity.valid).toBe(true)
    for (const stage of $range(1, 4)) assertEntityCorrect(stage)
    expect(stagesWithUpdatedWires(entity)).toEqual([4])
  })

  test("changed: updates from the lowest changed stage, with wires", () => {
    content.addEntity(entity)
    setWorldStackSizes(9)
    transaction(() => {
      setStackSize(4, 4)
      setStackSize(3, 3)
      expect(getWorldStackSizes()).toEqual([9, 9, 9, 9])
    })
    expect(getWorldStackSizes()).toEqual([9, 9, 3, 4])
    expect(stagesWithUpdatedWires(entity)).toEqual([3, 4])
    expect(stagesWithHighlight(entity, "configChangedHighlight")).toEqual([3, 4])
  })

  test("changed below the new stages of a raised last stage: updates each stage once", () => {
    entity._asMut().setLastStage(3)
    content.addEntity(entity)
    transaction(() => {
      setStackSize(3, 3)
      content.setEntityLastStage(entity, 4)
    })
    for (const stage of $range(1, 4)) assertEntityCorrect(stage)
    expect(stagesWithUpdatedWires(entity)).toEqual([3, 4])
  })

  test("wires changed: updates only the wires, in all its stages", () => {
    entity._asMut().setFirstStage(2)
    const other = newProjectEntity({ name: "inserter" }, Pos(2.5, 0.5), origDir, 2)
    content.addEntity(entity)
    content.addEntity(other)
    wp().getWorldEntity(entity, 2)!.inserter_stack_size_override = 9
    const { circuit_red } = defines.wire_connector_id
    transaction(() => {
      content.addWireConnection({ fromEntity: entity, toEntity: other, fromId: circuit_red, toId: circuit_red })
      expect(stagesWithUpdatedWires(entity)).toEqual([])
    })
    expect(wp().getWorldEntity(entity, 2)!.inserter_stack_size_override).toBe(9)
    expect(stagesWithUpdatedWires(entity)).toEqual([2, 3, 4])
    expect(stagesWithUpdatedWires(other)).toEqual([2, 3, 4])
  })

  test("added and deleted in one transaction: builds nothing", () => {
    transaction(() => {
      content.addEntity(entity)
      content.deleteEntity(entity)
    })
    for (const stage of $range(1, 4)) assertNothingPresent(stage)
  })

  test("deleted and put back in one transaction: keeps its world entities, and updates them", () => {
    content.addEntity(entity)
    const oldEntity = wp().getWorldEntity(entity, 1)
    transaction(() => {
      setStackSize(3, 3)
      const record = content.deleteEntity(entity)!
      expect(content.undo(record)).toBe(true)
    })
    expect(wp().getWorldEntity(entity, 1)).toBe(oldEntity)
    expect(getWorldStackSizes()).toEqual([1, 1, 3, 3])
    expect(stagesWithUpdatedWires(entity)).toEqual([1, 2, 3, 4])
  })

  test("dirty: updates only that stage, with wires and highlights", () => {
    content.addEntity(entity)
    setWorldStackSizes(9)
    wp().getWorldEntity(entity, 2)!.destroy()
    project.transactions.markDirty(entity, 2)
    project.transactions.markDirty(entity, 3)
    expect(getWorldStackSizes()).toEqual([9, 1, 1, 9])
    expect(stagesWithUpdatedWires(entity)).toEqual([2, 3])
    expect(stagesWithHighlight(entity, "errorOutline")).toEqual([])
  })

  test("for rebuild: makes the world entity of only that stage again, with wires", () => {
    content.addEntity(entity)
    setWorldStackSizes(9)
    const oldEntity = wp().getWorldEntity(entity, 3)!
    project.transactions.markForRebuild(entity, 3)
    expect(oldEntity.valid).toBe(false)
    expect(getWorldStackSizes()).toEqual([9, 9, 1, 9])
    expect(stagesWithUpdatedWires(entity)).toEqual([3])
  })

  test("for rebuild: destroys all of them before it builds the first", () => {
    const other = newProjectEntity({ name: "iron-chest" }, Pos(2.5, 0.5), 0, 1)
    content.addEntity(entity)
    content.addEntity(other)
    const oldEntities = [entity, other].map((each) => wp().getWorldEntity(each, 2)!)
    onBuilt = () => {
      for (const oldEntity of oldEntities) expect(oldEntity.valid).toBe(false)
      expect(wp().getWorldEntity(other, 2)).toBeNil()
    }
    transaction(() => {
      project.transactions.markForRebuild(entity, 2)
      project.transactions.markForRebuild(other, 2)
    })
    expect(onBuilt).toBeNil()
    for (const each of [entity, other]) expect(wp().getWorldEntity(each, 2)).toBeAny()
  })

  test("missing: shows a preview with an error, and leaves the other stages alone", () => {
    entity._asMut().applyUpgradeAtStage(2, { name: "fast-inserter" })
    content.addEntity(entity)
    setWorldStackSizes(9)
    project.transactions.markMissing(entity, 2)
    assertHasPreview(2)
    expect(findPreviewEntity(2).name).toBe(Prototypes.PreviewEntityPrefix + "fast-inserter")
    expect(stagesWithHighlight(entity, "errorOutline")).toEqual([2])
    for (const stage of [1, 3, 4]) expect(wp().getWorldEntity(entity, stage)!.inserter_stack_size_override).toBe(9)
  })

  describe("a marked stage that is updated anyway", () => {
    test("missing: is not rebuilt, and the stages after it still get the change", () => {
      content.addEntity(entity)
      // The next update must not use the settings of this one.
      content.addEntity(newProjectEntity({ name: "inserter", override_stack_size: 7 }, Pos(2.5, 0.5), 0, 1))
      transaction(() => {
        setStackSize(2, 2)
        project.transactions.markMissing(entity, 2)
      })
      expect(wp().getWorldEntity(entity, 2)).toBeNil()
      expect(stagesWithHighlight(entity, "errorOutline")).toEqual([2])
      for (const stage of [3, 4]) expect(wp().getWorldEntity(entity, stage)!.inserter_stack_size_override).toBe(2)
    })

    test("missing: is not rebuilt when an earlier stage is dirty", () => {
      entity._asMut().setLastStage(4)
      content.addEntity(entity)
      transaction(() => {
        project.transactions.markMissing(entity, 3)
        project.transactions.markDirty(entity, 1)
      })
      expect([1, 2, 3, 4].map((stage) => wp().hasErrorAt(entity, stage))).toEqual([false, false, true, false])
    })

    test("for rebuild: is made again with the change", () => {
      content.addEntity(entity)
      const oldEntities = [1, 2, 3, 4].map((stage) => wp().getWorldEntity(entity, stage)!)
      transaction(() => {
        setStackSize(2, 2)
        project.transactions.markForRebuild(entity, 3)
      })
      expect(getWorldStackSizes()).toEqual([1, 2, 2, 2])
      expect(oldEntities.map((oldEntity) => oldEntity.valid)).toEqual([true, true, false, true])
    })
  })

  describe("a mark in a stage the entity is not in", () => {
    test.each(["markDirty", "markMissing", "markForRebuild"] as const)("%s", (mark) => {
      const mut = entity._asMut()
      mut.setFirstStage(2)
      mut.setLastStage(3)
      content.addEntity(entity)
      transaction(() => {
        project.transactions[mark](entity, 1)
        project.transactions[mark](entity, 4)
      })
      assertHasPreview(1)
      assertEntityCorrect(2)
      assertEntityCorrect(3)
      assertNothingPresent(4)
      expect(stagesWithHighlight(entity, "errorOutline")).toEqual([])
    })
  })

  test.each(["markDirty", "markMissing", "markForRebuild"] as const)("%s, then deleted: only destroys", (mark) => {
    content.addEntity(entity)
    transaction(() => {
      project.transactions[mark](entity, 2)
      content.deleteEntity(entity)
    })
    for (const stage of $range(1, 4)) assertNothingPresent(stage)
    expect(stagesWithHighlight(entity, "errorOutline")).toEqual([])
  })

  describe("adopted", () => {
    function createAt(stage: StageNumber, stackSize: number): LuaEntity {
      const value: TestEntity = { name: "inserter", override_stack_size: stackSize }
      return createEntity(surfaces[stage - 1], entity.position, entity.direction, value, nil)!
    }
    function addAndClearStage(stage: StageNumber): void {
      content.addEntity(entity)
      setWorldStackSizes(9)
      wp().getWorldEntity(entity, stage)!.destroy()
    }

    test("updates the adopted entity in place, and leaves the other stages alone", () => {
      addAndClearStage(3)
      const luaEntity = createAt(3, 5)
      transaction(() => {
        project.transactions.adopt(entity, 3, luaEntity)
        expect(wp().getWorldEntity(entity, 3)).toBe(luaEntity)
        expect(luaEntity.inserter_stack_size_override).toBe(5)
      })
      expect(wp().getWorldEntity(entity, 3)).toBe(luaEntity)
      expect(getWorldStackSizes()).toEqual([9, 9, 1, 9])
      expect(luaEntity.minable).toBe(false)
      expect(stagesWithUpdatedWires(entity)).toEqual([3])
    })

    test("does nothing if it was already the world entity", () => {
      content.addEntity(entity)
      setWorldStackSizes(9)
      project.transactions.adopt(entity, 3, wp().getWorldEntity(entity, 3)!)
      expect(getWorldStackSizes()).toEqual([9, 9, 9, 9])
    })

    test("with a change below it: updates each stage once", () => {
      addAndClearStage(3)
      transaction(() => {
        project.transactions.adopt(entity, 3, createAt(3, 5))
        setStackSize(2, 2)
      })
      expect(getWorldStackSizes()).toEqual([9, 2, 2, 2])
      expect(stagesWithUpdatedWires(entity)).toEqual([2, 3, 4])
    })

    test("with a change above it: updates both", () => {
      addAndClearStage(2)
      transaction(() => {
        project.transactions.adopt(entity, 2, createAt(2, 5))
        setStackSize(4, 4)
      })
      expect(getWorldStackSizes()).toEqual([9, 1, 9, 4])
      expect(stagesWithUpdatedWires(entity)).toEqual([4, 2])
    })

    test("for an added entity: does not build another one, or update its wires", () => {
      const luaEntity = createAt(2, 5)
      transaction(() => {
        content.addEntity(entity)
        project.transactions.adopt(entity, 2, luaEntity)
      })
      expect(wp().getWorldEntity(entity, 2)).toBe(luaEntity)
      expect(getWorldStackSizes()).toEqual([1, 1, 1, 1])
      expect(stagesWithUpdatedWires(entity)).toEqual([])
    })

    test("before the first stage: becomes a preview", () => {
      entity._asMut().setFirstStage(3)
      content.addEntity(entity)
      const luaEntity = createAt(2, 5)
      project.transactions.adopt(entity, 2, luaEntity)
      expect(luaEntity.valid).toBe(false)
      assertHasPreview(2)
    })

    test("past the last stage: is destroyed", () => {
      entity._asMut().setLastStage(2)
      content.addEntity(entity)
      const luaEntity = createAt(3, 5)
      project.transactions.adopt(entity, 3, luaEntity)
      expect(luaEntity.valid).toBe(false)
      assertNothingPresent(3)
    })

    test("then deleted: is destroyed", () => {
      addAndClearStage(3)
      const luaEntity = createAt(3, 5)
      transaction(() => {
        project.transactions.adopt(entity, 3, luaEntity)
        content.deleteEntity(entity)
      })
      expect(luaEntity.valid).toBe(false)
      for (const stage of $range(1, 4)) assertNothingPresent(stage)
    })
  })

  test("deleting each entity in a loop over all entities reaches every one", () => {
    for (const x of [0, 1, 2]) content.addEntity(newProjectEntity({ name: "iron-chest" }, Pos(x + 0.5, 0.5), 0, 1))
    for (const other of content.allEntities()) content.deleteEntity(other)
    expect(content.countNumEntities()).toBe(0)
    expect(findAnyEntity(1)).toBeNil()
  })

  test("destroys before it builds, whichever change came first", () => {
    const lowered = newProjectEntity({ name: "iron-chest" }, Pos(2.5, 0.5), 0, 1)
    content.addEntity(entity)
    content.addEntity(lowered)
    const replacement1 = newProjectEntity({ name: "stone-wall" }, entity.position, 0, 1)
    const replacement2 = newProjectEntity({ name: "stone-wall" }, lowered.position, 0, 3)
    transaction(() => {
      content.addEntity(replacement1)
      content.addEntity(replacement2)
      content.deleteEntity(entity)
      content.setEntityLastStage(lowered, 2)
    })
    for (const stage of $range(1, 4)) expect(wp().hasErrorAt(replacement1, stage)).toBe(false)
    for (const stage of $range(3, 4)) expect(wp().hasErrorAt(replacement2, stage)).toBe(false)
    expect(stagesWithHighlight(replacement1, "errorOutline")).toEqual([])
  })

  describe("while world updates are blocked", () => {
    let addedEntity: ProjectEntity
    before_each(() => {
      addedEntity = newProjectEntity({ name: "iron-chest" }, Pos(2.5, 0.5), 0, 1)
      content.addEntity(entity)
      _setWorldUpdatesBlocked(true)
    })
    after_each(() => {
      _setWorldUpdatesBlocked(false)
    })

    test("does not build, update, or destroy past the last stage", () => {
      content.addEntity(addedEntity)
      setStackSize(2, 2)
      expect(getWorldStackSizes()).toEqual([1, 1, 1, 1])
      expect(stagesWithHighlight(entity, "configChangedHighlight")).toEqual([])
      content.setEntityLastStage(entity, 2)
      expect(wp().getWorldEntity(entity, 4)).toBeAny()
      expect(wp().getWorldOrPreviewEntity(addedEntity, 1)).toBeNil()
    })

    test("does not update wires", () => {
      const { circuit_red } = defines.wire_connector_id
      content.addEntity(addedEntity)
      content.addWireConnection({ fromEntity: entity, toEntity: addedEntity, fromId: circuit_red, toId: circuit_red })
      expect(wireUpdater.updateWireConnectionsAtStage).not.toHaveBeenCalled()
    })

    test("ignores marks", () => {
      const oldEntity = wp().getWorldEntity(entity, 2)!
      setWorldStackSizes(9)
      transaction(() => {
        project.transactions.markForRebuild(entity, 2)
        project.transactions.markMissing(entity, 3)
        project.transactions.markDirty(entity, 4)
      })
      expect(oldEntity.valid).toBe(true)
      expect(getWorldStackSizes()).toEqual([9, 9, 9, 9])
    })

    test("adopts an entity, but does not update it", () => {
      wp().getWorldEntity(entity, 2)!.destroy()
      const value: TestEntity = { name: "inserter", override_stack_size: 5 }
      const luaEntity = createEntity(surfaces[1], entity.position, entity.direction, value, nil)!
      project.transactions.adopt(entity, 2, luaEntity)
      expect(wp().getWorldEntity(entity, 2)).toBe(luaEntity)
      expect(getWorldStackSizes()).toEqual([1, 5, 1, 1])
    })

    test("still destroys a deleted entity", () => {
      content.deleteEntity(entity)
      for (const stage of $range(1, 4)) assertNothingPresent(stage)
    })
  })

  describe("a write raised while it builds", () => {
    test("deletes an entity that is still to be built: does not build it", () => {
      const other = newProjectEntity({ name: "iron-chest" }, Pos(2.5, 0.5), 0, 1)
      onBuilt = () => content.deleteEntity(other)
      transaction(() => {
        content.addEntity(entity)
        content.addEntity(other)
      })
      expect(onBuilt).toBeNil()
      assertEntityCorrect(1)
      for (const stage of $range(1, 4)) {
        expect(wp().getWorldOrPreviewEntity(other, stage)).toBeNil()
        expect(surfaces[stage - 1].find_entities_filtered({ position: other.position })).toEqual([])
      }
    })

    test("marks an entity for rebuild: is rebuilt once, before or after its own turn", () => {
      content.addEntity(entity)
      const other = newProjectEntity({ name: "iron-chest" }, Pos(2.5, 0.5), 0, 1)
      content.addEntity(other)
      const oldEntity = wp().getWorldEntity(other, 2)!
      let rebuilt: LuaEntity | nil
      onBuilt = () => {
        project.transactions.markForRebuild(other, 2)
        rebuilt = wp().getWorldEntity(other, 2)
      }
      transaction(() => {
        project.transactions.markForRebuild(entity, 2)
        project.transactions.markDirty(other, 2)
      })
      expect(oldEntity.valid).toBe(false)
      expect(rebuilt).toBeAny()
      expect(wp().getWorldEntity(other, 2)).toBe(rebuilt)
      expect(surfaces[1].count_entities_filtered({ name: "iron-chest" })).toBe(1)
    })

    test("changes an entity: reaches the world", () => {
      content.addEntity(entity)
      const other = newProjectEntity({ name: "iron-chest" }, Pos(2.5, 0.5), 0, 1)
      onBuilt = () => setStackSize(3, 3)
      content.addEntity(other)
      expect(onBuilt).toBeNil()
      expect(getWorldStackSizes()).toEqual([1, 1, 3, 3])
      expect(wp().getWorldEntity(other, 4)).toBeAny()
    })
  })
})

describe("underground pair", () => {
  let leftWorldEntity: LuaEntity
  let middleUg: ProjectEntity<UndergroundBeltEntity>
  let rightUg: ProjectEntity<UndergroundBeltEntity>
  before_each(() => {
    leftWorldEntity = surfaces[0].create_entity({
      name: "underground-belt",
      type: "output",
      position: Pos(-0.5, 0.5),
      direction: defines.direction.west,
      force: "player",
    })!
    assert(leftWorldEntity)
    middleUg = newProjectEntity({ name: "underground-belt", type: "input" }, Pos(0.5, 0.5), defines.direction.east, 1)
    project.content.addEntity(middleUg)
    wp().updateWorldEntities(middleUg, 1)
    const middleWorldEntity = wp().getWorldEntity(middleUg, 1)!
    assert(middleWorldEntity)

    rightUg = newProjectEntity({ name: "underground-belt", type: "output" }, Pos(1.5, 0.5), defines.direction.east, 1)
    project.content.addEntity(rightUg)
    wp().updateWorldEntities(rightUg, 1)

    expect(wp().getWorldEntity(rightUg, 1)).toMatchTable({
      underground_belt_neighbour: middleWorldEntity,
    })
  })
  test("deleteWorldEntities on underground belt calls update highlights on all pairs", () => {
    wp().replaceWorldOrPreviewEntity(
      middleUg,
      1,
      createPreviewEntity(
        surfaces[0],
        Pos(0.5, 0.5),
        defines.direction.east,
        Prototypes.PreviewEntityPrefix + "underground-belt",
      ),
    )
    project.content.deleteEntity(middleUg)
    expect(wp().getWorldOrPreviewEntity(middleUg, 1)).toBeNil()
  })
  test("bug: deleteWorldEntities on underground belt does not crash if is preview", () => {
    project.content.deleteEntity(middleUg)
    expect(wp().getWorldEntity(rightUg, 1)).toMatchTable({
      underground_belt_neighbour: leftWorldEntity,
    })
    // Connecting to it flips the belt, which is then flipped back, as the neighbour is not in the project.
    expect(wp().hasErrorAt(rightUg, 1)).toBe(false)
    expect(wp().entityStorage.get(rightUg, "errorOutline", 1)).toBeNil()
  })
  test("deleting both ends in one transaction destroys both", () => {
    project.transactions.transaction(() => {
      project.content.deleteEntity(middleUg)
      project.content.deleteEntity(rightUg)
    })
    for (const ug of [middleUg, rightUg]) {
      for (const stage of $range(1, 4)) expect(wp().getWorldOrPreviewEntity(ug, stage)).toBeNil()
      expect(wp().entityStorage.get(ug, "errorOutline", 1)).toBeNil()
    }
  })
  test("deleting one end and rotating the other in one transaction leaves no error", () => {
    project.transactions.transaction(() => {
      project.content.deleteEntity(middleUg)
      project.content.setEntityDirection(rightUg, defines.direction.west)
      project.content.setTypeProperty(rightUg, "input")
    })
    expect(wp().hasErrorAt(rightUg, 1)).toBe(false)
    expect(wp().entityStorage.get(rightUg, "errorOutline", 1)).toBeNil()
  })
  test("a dirty belt of the wrong type is flipped, and its neighbour then shows an error", () => {
    const mut = rightUg._asMut()
    mut.setTypeProperty("input")
    mut.direction = defines.direction.west
    wp().updateAllHighlights(rightUg)
    expect(wp().entityStorage.get(rightUg, "errorOutline", 1)).toBeAny()

    project.transactions.markDirty(rightUg, 1)
    expect(wp().hasErrorAt(rightUg, 1)).toBe(false)
    expect(wp().entityStorage.get(rightUg, "errorOutline", 1)).toBeNil()
    expect(wp().hasErrorAt(middleUg, 1)).toBe(true)
    expect(wp().entityStorage.get(middleUg, "errorOutline", 1)).toBeAny()
  })

  test("refreshEntity with force=true still rotates underground even if errored", () => {
    const rightMut = rightUg._asMut()
    rightMut.setTypeProperty("input")
    rightMut.direction = defines.direction.west
    expect(wp().hasErrorAt(rightUg, 1)).toBe(true)

    wp().getWorldEntity(middleUg, 1)!.rotate()
    wp().refreshEntity(middleUg, 1)

    expect(rightUg).toMatchTable({
      firstValue: { type: "input" },
      direction: defines.direction.west,
    })
    expect(middleUg).toMatchTable({
      firstValue: { type: "input" },
      direction: defines.direction.east,
    })
    expect(wp().getWorldEntity(rightUg, 1)).toMatchTable({
      belt_to_ground_type: "output",
      direction: defines.direction.east,
    })
    expect(wp().getWorldEntity(middleUg, 1)).toMatchTable({
      belt_to_ground_type: "input",
      direction: defines.direction.east,
    })
  })
})

describe("onFlush() with connected underground belts", () => {
  const { east, west } = defines.direction
  type Belt = ProjectEntity<UndergroundBeltEntity>

  // Whether an update can flip a belt depends on the project of its surface.
  before_each(() => {
    const { surfaces, settings, content, worldPresentation, actions } = createProject("test", 4)
    project = { surfaces, settings, content, worldPresentation, transactions: actions.transactions }
  })
  after_each(() => {
    _deleteAllProjects()
  })

  function addBelt(x: number, type: "input" | "output"): Belt {
    const belt = newProjectEntity<UndergroundBeltEntity>({ name: "underground-belt", type }, Pos(x, 0.5), east, 1)
    project.content.addEntity(belt)
    return belt
  }
  function flipInContent(belt: Belt): void {
    project.content.setEntityDirection(belt, belt.direction == east ? west : east)
    project.content.setTypeProperty(belt, belt.firstValue.type == "input" ? "output" : "input")
  }
  function flipInWorld(belt: Belt, stage: StageNumber): void {
    forceFlipUnderground(wp().getWorldEntity(belt, stage)!)
  }
  /** Also checks that the highlights show the same. */
  function stagesWithError(belt: Belt): StageNumber[] {
    const stages = [1, 2, 3, 4]
    const shown = stages.filter((stage) => wp().entityStorage.get(belt, "errorOutline", stage) != nil)
    expect(shown).toEqual(stages.filter((stage) => wp().hasErrorAt(belt, stage)))
    return shown
  }
  function expectConnected(belt1: Belt, belt2: Belt, stage: StageNumber): void {
    const neighbor = wp().getWorldEntity(belt1, stage)!.underground_belt_neighbour
    expect(neighbor).not.toBeNil()
    expect(neighbor).toEqual(wp().getWorldEntity(belt2, stage))
  }

  describe("a pair", () => {
    let left: Belt
    let right: Belt
    before_each(() => {
      left = addBelt(0.5, "input")
      right = addBelt(2.5, "output")
      expectConnected(left, right, 1)
    })

    test.each([false, true])("rotated and upgraded, reversed: %s", (reversed) => {
      project.transactions.transaction(() => {
        for (const belt of reversed ? [right, left] : [left, right]) {
          flipInContent(belt)
          project.content.applyEntityUpgrade(belt, 1, { name: "fast-underground-belt" })
        }
      })
      for (const stage of $range(1, 4)) {
        expectConnected(left, right, stage)
        for (const belt of [left, right]) {
          expect(wp().getWorldEntity(belt, stage)).toMatchTable({ name: "fast-underground-belt", direction: west })
        }
      }
      expect(stagesWithError(left)).toEqual([])
      expect(stagesWithError(right)).toEqual([])
    })

    test.each([false, true])("both dirty and wrong in the world, reversed: %s", (reversed) => {
      flipInWorld(left, 2)
      expect(wp().hasErrorAt(right, 2)).toBe(true)
      project.transactions.transaction(() => {
        for (const belt of reversed ? [right, left] : [left, right]) project.transactions.markDirty(belt, 2)
      })
      expect(stagesWithError(left)).toEqual([])
      expect(stagesWithError(right)).toEqual([])
    })

    test("only one end changed in the content: shows an error there, and leaves the other end alone", () => {
      const rightWorldEntity = wp().getWorldEntity(right, 1)
      project.transactions.transaction(() => flipInContent(left))
      expect(stagesWithError(left)).toEqual([1, 2, 3, 4])
      expect(stagesWithError(right)).toEqual([])
      expect(wp().getWorldEntity(right, 1)).toEqual(rightWorldEntity)
    })

    test("deleting the end that kept the other from being flipped", () => {
      project.transactions.transaction(() => flipInContent(left))
      expect(stagesWithError(left)).toEqual([1, 2, 3, 4])
      project.content.deleteEntity(right)
      expect(stagesWithError(left)).toEqual([])
    })

    test("a dirty end that is gone from the world: is built, and its pair is flipped back", () => {
      wp().getWorldEntity(left, 2)!.destroy()
      flipInWorld(right, 2)
      project.transactions.markDirty(left, 2)
      expectConnected(left, right, 2)
      expect(stagesWithError(left)).toEqual([])
      expect(stagesWithError(right)).toEqual([])
    })

    test("a missing end: its pair is flipped back", () => {
      wp().getWorldEntity(left, 2)!.destroy()
      flipInWorld(right, 2)
      project.transactions.markMissing(left, 2)
      expect(stagesWithError(left)).toEqual([2])
      expect(stagesWithError(right)).toEqual([])
    })

    test.each([false, true])("both ends go missing, in one transaction: %s", (inOneTransaction) => {
      const markBoth = () => {
        for (const belt of [left, right]) project.transactions.markMissing(belt, 2)
      }
      if (inOneTransaction) project.transactions.transaction(markBoth)
      else markBoth()
      for (const belt of [left, right]) {
        expect(wp().getWorldEntity(belt, 2)).toBeNil()
        expect(stagesWithError(belt)).toEqual([2])
      }
    })
  })

  describe("a world neighbour that is not the pair", () => {
    let left: Belt
    let middle: Belt
    let right: Belt
    before_each(() => {
      left = addBelt(0.5, "input")
      middle = addBelt(1.5, "output")
      right = addBelt(2.5, "output")
      project.transactions.markMissing(middle, 2)
      expect(findUndergroundPair(project.content, left, 2)).toBe(middle)
      expectConnected(left, right, 2)
    })

    test("is flipped along with a dirty belt, and shows an error", () => {
      project.transactions.transaction(() => {
        flipInContent(left)
        flipInContent(middle)
        project.transactions.markMissing(middle, 2)
      })
      expect(stagesWithError(left)).toEqual([2])
      expect(stagesWithError(right)).toEqual([])

      project.transactions.markDirty(left, 2)
      expect(stagesWithError(left)).toEqual([])
      expect(stagesWithError(right)).toEqual([2])
    })

    test("is flipped back along with the belt", () => {
      flipInWorld(left, 2)
      wp().updateAllHighlights(right)
      expect(stagesWithError(right)).toEqual([2])
      project.transactions.markDirty(left, 2)
      expect(stagesWithError(left)).toEqual([])
      expect(stagesWithError(right)).toEqual([])
    })
  })

  test("a belt that is connected to another when its neighbour ends there shows if that flips it", () => {
    const left = addBelt(0.5, "input")
    const middle = addBelt(1.5, "output")
    const right = addBelt(2.5, "output")
    project.transactions.transaction(() => {
      flipInContent(left)
      flipInContent(middle)
    })
    project.content.setEntityLastStage(middle, 2)
    expectConnected(left, middle, 2)
    expectConnected(left, right, 3)
    expect([...stagesWithError(left), ...stagesWithError(right)]).toEqual([3, 4])
  })
})

test("rebuildStage", () => {
  const entity1 = newProjectEntity({ name: "transport-belt" }, Pos(0, 0), 0, 1)
  const entity2 = newProjectEntity({ name: "iron-chest" }, Pos(1, 1), 0, 2)
  const entity3 = newProjectEntity({ name: "iron-chest" }, Pos(1, 1), 0, 2)
  project.content.addEntity(entity1)
  project.content.addEntity(entity2)
  project.content.addEntity(entity3)

  const pos1 = Pos(0, 0)
  const tile1 = createProjectTile()
  tile1.setTileAtStage(1, "concrete")
  project.content.setTile(pos1, tile1)

  const surface = project.surfaces.getSurface(2)!
  const chest = surface.create_entity({
    name: "iron-chest",
    position: Pos(0, 0),
  })!

  wp().rebuildStage(2)

  expect(chest.valid).toBe(false)
  expect(wp().getWorldEntity(entity1, 2)).toBeAny()
  expect(wp().getWorldEntity(entity2, 2)).toBeAny()
  expect(wp().getWorldOrPreviewEntity(entity3, 2)).toBeAny()
  expect(wp().getWorldEntity(entity3, 2)).toBeNil()

  expect(surface.get_tile(0, 0).name).toBe("concrete")
})

describe("circuit wires", () => {
  let entity1: ProjectEntity
  let entity2: ProjectEntity
  before_each(() => {
    doModuleMock(_wireHandler, false)
    game.surfaces[1].find_entities().forEach((e) => e.destroy())
    entity1 = newProjectEntity({ name: "arithmetic-combinator" }, Pos(5.5, 6), 0, 1)
    entity2 = newProjectEntity({ name: "arithmetic-combinator" }, Pos(5.5, 8), 0, 1)
    project.content.addEntity(entity1)
    project.content.addEntity(entity2)
  })

  function doAdd() {
    wp().updateWorldEntities(entity1, 1)
    wp().updateWorldEntities(entity2, 1)
    return getWorldEntities()
  }

  function getWorldEntities() {
    const luaEntity1 = wp().getWorldEntity(entity1, 1)!
    const luaEntity2 = wp().getWorldEntity(entity2, 1)!
    return { luaEntity1, luaEntity2 }
  }

  function addExtraWires({ luaEntity1, luaEntity2 }: { luaEntity1: LuaEntity; luaEntity2: LuaEntity }) {
    luaEntity1
      .get_wire_connector(defines.wire_connector_id.combinator_input_red, true)
      .connect_to(luaEntity2.get_wire_connector(defines.wire_connector_id.combinator_output_red, true))

    luaEntity2
      .get_wire_connector(defines.wire_connector_id.combinator_input_green, true)
      .connect_to(luaEntity1.get_wire_connector(defines.wire_connector_id.combinator_output_green, true))
  }

  function addWireToProject() {
    project.content.addWireConnection({
      fromEntity: entity1,
      toEntity: entity2,
      fromId: defines.wire_connector_id.combinator_input_red,
      toId: defines.wire_connector_id.combinator_output_red,
    })
  }

  function assertSingleWire({ luaEntity1, luaEntity2 }: { luaEntity1: LuaEntity; luaEntity2: LuaEntity }): void {
    expect(
      luaEntity1
        .get_wire_connector(defines.wire_connector_id.combinator_input_red, false)!
        .connections.map((c) => [c.target.owner, c.target.wire_connector_id]),
    ).toEqual([[luaEntity2, defines.wire_connector_id.combinator_output_red]])
  }

  function assertNoConnections(entity: LuaEntity): void {
    for (const [, connector] of pairs(entity.get_wire_connectors(false))) {
      expect(connector.connections).toEqual([])
    }
  }

  test("can remove circuit wires", () => {
    const { luaEntity1, luaEntity2 } = doAdd()
    addExtraWires({ luaEntity1, luaEntity2 })
    wp().refreshEntity(entity1, 1)
    assertNoConnections(luaEntity1)
    assertNoConnections(luaEntity2)
  })
  test("can add circuit wires", () => {
    addWireToProject()
    assertSingleWire(doAdd())
  })
  test("can remove extra circuit wires", () => {
    addWireToProject()
    const entities = doAdd()
    addExtraWires(entities)
    wp().refreshEntity(entity1, 1)
    assertSingleWire(entities)
  })
  test("adding two wired entities in one transaction connects them", () => {
    project.content.deleteEntity(entity1)
    project.content.deleteEntity(entity2)
    project.transactions.transaction(() => {
      project.content.addEntity(entity1)
      project.content.addEntity(entity2)
      addWireToProject()
    })
    assertSingleWire(getWorldEntities())
  })
  test("deleting an entity in a transaction removes its wires from the other end", () => {
    addWireToProject()
    const { luaEntity2 } = getWorldEntities()
    project.transactions.transaction(() => project.content.deleteEntity(entity1))
    assertNoConnections(luaEntity2)
  })
  test("deleting an entity and putting it back in one transaction restores its wires", () => {
    addWireToProject()
    const entities = getWorldEntities()
    project.transactions.transaction(() => {
      const record = project.content.deleteEntity(entity1)!
      expect(project.content.undo(record)).toBe(true)
    })
    expect(getWorldEntities()).toEqual(entities)
    assertSingleWire(entities)
  })
  test("deleting an entity and putting it back without its wires removes them from the world", () => {
    addWireToProject()
    const { luaEntity1, luaEntity2 } = getWorldEntities()
    project.transactions.transaction(() => {
      project.content.deleteEntity(entity1)
      project.content.addEntity(entity1)
    })
    assertNoConnections(luaEntity1)
    assertNoConnections(luaEntity2)
  })
})

describe("tiles", () => {
  before_each(() => {
    for (const s of surfaces) {
      s.build_checkerboard(BBox.coords(-2, -2, 2, 2))
    }
  })
  let running = false
  let events: EventData[] = []
  before_each(() => {
    running = true
  })
  Events.script_raised_set_tiles((e) => {
    if (running) {
      events.push(e)
    }
  })
  after_each(() => {
    running = false
    events = []
  })
  describe("updateTilesInRange", () => {
    const position = { x: 0, y: 0 }

    before_each(() => {
      for (let stage = 1; stage <= 4; stage++) {
        const surface = project.surfaces.getSurface(stage)!
        surface.set_tiles([{ position, name: "lab-white" }], true, false)
      }
    })

    test("updates tile value in range", () => {
      const tile = createProjectTile()
      tile.setTileAtStage(2, "concrete")
      project.content.setTile(position, tile)

      wp().updateTilesInRange(position, 2, nil)

      expect(project.surfaces.getSurface(1)!.get_tile(0, 0).name).toBe("lab-white")
      expect(project.surfaces.getSurface(2)!.get_tile(0, 0).name).toBe("concrete")
      expect(project.surfaces.getSurface(3)!.get_tile(0, 0).name).toBe("concrete")
    })

    test("handles nil values by resetting to default", () => {
      const tile = createProjectTile()
      tile.setTileAtStage(2, "concrete")
      tile.setTileAtStage(4, nil)
      project.content.setTile(position, tile)

      wp().updateTilesInRange(position, 1, nil)

      expect(project.surfaces.getSurface(2)!.get_tile(0, 0).name).toBe("concrete")
      expect(project.surfaces.getSurface(3)!.get_tile(0, 0).name).toBe("concrete")
      expect(project.surfaces.getSurface(4)!.get_tile(0, 0).name).not.toBe("concrete")
    })

    test("respects toStage parameter", () => {
      const tile = createProjectTile()
      tile.setTileAtStage(2, "concrete")
      project.content.setTile(position, tile)

      wp().updateTilesInRange(position, 2, 3)

      expect(project.surfaces.getSurface(2)!.get_tile(0, 0).name).toBe("concrete")
      expect(project.surfaces.getSurface(3)!.get_tile(0, 0).name).toBe("concrete")
      expect(project.surfaces.getSurface(4)!.get_tile(0, 0).name).toBe("lab-white")
    })

    test("returns collision info when tile can't be set due to entity", () => {
      const tile = createProjectTile()
      tile.setTileAtStage(1, "concrete")
      project.content.setTile(position, tile)

      for (let stage = 1; stage <= 4; stage++) {
        project.surfaces.getSurface(stage)!.set_tiles([{ position, name: "concrete" }], true, false)
      }

      const surface2 = project.surfaces.getSurface(2)!
      surface2.create_entity({
        name: "iron-chest",
        position: { x: 0.5, y: 0.5 },
      })

      tile.setTileAtStage(1, "water")

      const collision = wp().updateTilesInRange(position, 1, nil)

      expect(collision).not.toBeNil()
      expect(collision!.stage).toBe(2)
      expect(collision!.actualValue).toBe("concrete")

      expect(project.surfaces.getSurface(1)!.get_tile(0, 0).name).toBe("water")
      expect(project.surfaces.getSurface(2)!.get_tile(0, 0).name).toBe("concrete")
    })

    test("returns nil when no collision occurs", () => {
      const tile = createProjectTile()
      tile.setTileAtStage(2, "concrete")
      project.content.setTile(position, tile)

      const collision = wp().updateTilesInRange(position, 2, nil)

      expect(collision).toBeNil()
    })
  })
})
