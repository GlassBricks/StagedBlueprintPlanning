// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BlueprintInsertPlan, EntitySearchFilters, EventData, LuaEntity, LuaSurface } from "factorio:runtime"
import expect from "tstl-expect"
import { Prototypes } from "../../../constants"
import { Entity, UndergroundBeltEntity } from "../../../entity/Entity"
import { createEntity, forceFlipUnderground, saveEntity } from "../../../entity/save-load"
import { Events } from "../../../lib"
import { BBox, Pos } from "../../../lib/geometry"
import { ContentMutator } from "../../../project/content/ContentMutator"
import { ProjectContent } from "../../../project/content/ProjectContent"
import { newProjectEntity, ProjectEntity, StageNumber } from "../../../project/content/ProjectEntity"
import { findUndergroundPair } from "../../../project/content/underground-belt"
import { ProjectWireConnection } from "../../../project/content/wire-connection"
import { _deleteAllProjects, createProject } from "../../../project/Project"
import { getProjectServices } from "../../../project/project-services"
import { HighlightTypes } from "../../../project/world/world-entity-types"
import { WorldPresentation } from "../../../project/world/WorldPresentation"
import { createRollingStock } from "../../entity/createRollingStock"
import { moduleInsertPlan, simpleInsertPlan } from "../../entity/entity-util"
import { createMockProject, MockProject, setupTestSurfaces } from "../Project-mock"

interface TestEntity extends Entity {
  name: "inserter" | "fast-inserter" | "assembling-machine-3"
  override_stack_size?: number
  recipe?: string
  items?: BlueprintInsertPlan[]
}
let project: MockProject
let entity: ProjectEntity<TestEntity>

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

/** Puts a wall in the place of the world entity, so that it can't be built. Returns the wall. */
function blockAt(entity: ProjectEntity, stage: StageNumber): LuaEntity {
  wp().getWorldEntity(entity, stage)?.destroy()
  const surface = project.surfaces.getSurface(stage)!
  return surface.create_entity({ name: "stone-wall", position: entity.position, force: "player" })!
}
function causeErrorAt(entity: ProjectEntity, stage: StageNumber): void {
  const blocker = blockAt(entity, stage)
  project.mutator.markDirty(entity, stage)
  blocker.destroy()
}

const excludeFromFind: string[] = ["highlight-box"]
/** Only used for wires, so not found below. */
const neighborValue = { name: "wooden-chest" }
const neighborPos = Pos(0.5, 3.5)

function findFirst(i: StageNumber, filters: EntitySearchFilters): LuaEntity {
  return surfaces[i - 1].find_entities_filtered(filters).filter((entity) => entity.name != neighborValue.name)[0]
}
function findPreviewEntity(i: StageNumber): LuaEntity {
  return findFirst(i, { type: ["simple-entity-with-owner", "rail-remnants"] })
}
function findMainEntity(i: StageNumber): LuaEntity {
  return findFirst(i, { type: ["simple-entity-with-owner", "rail-remnants", ...excludeFromFind], invert: true })
}
function findAnyEntity(i: StageNumber): LuaEntity | nil {
  return findFirst(i, { type: excludeFromFind, invert: true })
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
  const value = saveEntity(worldEntity)[0] as TestEntity & { control_behavior?: unknown }
  // Factorio gives one to each inserter with a wire.
  delete value.control_behavior
  const valueAtStage = entity.getValueAtStage(i)
  expect(valueAtStage).toEqual(value)
  expect(entity.direction).toBe(worldEntity.direction)
  return worldEntity
}

describe("building an entity", () => {
  test.each([
    { label: "without stage diffs", withDiffs: false },
    { label: "with stage diffs", withDiffs: true },
  ])("builds its value at each stage, $label", ({ withDiffs }) => {
    if (withDiffs) {
      const mut = entity._asMut()
      mut._applyDiffAtStage(entity.firstStage, { override_stack_size: 2 })
      mut._applyDiffAtStage(3, { override_stack_size: 1 })
    }
    project.mutator.addEntity(entity)
    for (let i = 1; i <= 4; i++) assertEntityCorrect(i)
  })

  test("upgrades entities", () => {
    project.mutator.addEntity(entity)
    project.mutator.applyEntityUpgrade(entity, 1, { name: "fast-inserter" })
    for (let i = 1; i <= 4; i++) expect(assertEntityCorrect(i).name).toBe("fast-inserter")
  })

  function assertDestructible(luaEntity: LuaEntity, value: boolean) {
    expect(luaEntity.minable).toBe(value)
    expect(luaEntity.rotatable).toBe(value)
    expect(luaEntity.destructible).toBe(false)
  }

  test.each([
    { label: "adopted", withExisting: true },
    { label: "newly built", withExisting: false },
  ])("entities not in first stage are indestructible, $label", ({ withExisting }) => {
    entity._asMut().setFirstStage(2)
    project.mutator.transaction(() => {
      project.mutator.addEntity(entity)
      if (!withExisting) return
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
      project.mutator.adopt(entity, 3, luaEntity)
    })

    assertDestructible(assertEntityCorrect(2), true)
    assertDestructible(assertEntityCorrect(3), false)
    assertDestructible(assertEntityCorrect(4), false)
  })

  test("handles entity moving up", () => {
    project.mutator.addEntity(entity)
    project.mutator.setEntityFirstStage(entity, 2)

    expect(findMainEntity(1)).toBeNil()
    assertHasPreview(1)
    assertDestructible(assertEntityCorrect(2), true)
    assertDestructible(assertEntityCorrect(3), false)
  })

  test("rotates entities", () => {
    project.mutator.addEntity(entity)
    project.mutator.setEntityDirection(entity, defines.direction.west)
    for (let i = 1; i <= 3; i++) assertEntityCorrect(i)
  })

  test("un-rotates entities", () => {
    project.mutator.addEntity(entity)
    wp().getWorldEntity(entity, 2)!.direction = defines.direction.west
    project.mutator.markDirty(entity, 2)
    for (let i = 1; i <= 3; i++) assertEntityCorrect(i)
  })

  test("shows entity preview in all previous stages if is rolling stock", () => {
    const rollingStock = createRollingStock(surfaces[2 - 1])
    const [value] = saveEntity(rollingStock)
    entity = newProjectEntity(value!, rollingStock.position, rollingStock.direction, 2) as any
    rollingStock.destroy()

    project.mutator.addEntity(entity)

    assertHasPreview(1)
    const worldEntity = expect(findMainEntity(2)).toBeAny().getValue()
    const [foundValue] = saveEntity(worldEntity)
    expect(foundValue).toEqual(value)
    assertNothingPresent(3)
  })

  test("inserts modules", () => {
    entity._asMut().setStagedData(
      {
        name: "assembling-machine-3",
        items: [moduleInsertPlan(defines.inventory.crafter_modules, 4, 0, "productivity-module-3")],
      },
      nil,
      nil,
    )

    project.mutator.addEntity(entity)
    const luaEntity = expect(findMainEntity(2)).toBeAny().getValue()

    expect(luaEntity.get_module_inventory()?.get_item_count("productivity-module-3")).toBe(4)
  })

  test("inserts modules and item requests", () => {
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

    project.mutator.addEntity(entity)
    const luaEntity = expect(findMainEntity(2)).toBeAny().getValue()

    expect(luaEntity.get_module_inventory()?.get_item_count("productivity-module-3")).toBe(4)
    expect(luaEntity.item_request_proxy?.insert_plan).toEqual([plateInsertPlan])
  })
})

test("recreates an entity when its position changes", () => {
  project.mutator.addEntity(entity)
  const oldEntity = findMainEntity(1)
  expect(oldEntity).toBeAny()

  const newPos = { x: 2.5, y: 2.5 }
  project.mutator.changeEntityPosition(entity, newPos)

  const newEntity = findMainEntity(1)
  expect(newEntity).toBeAny()
  expect(newEntity).not.toBe(oldEntity)
  expect(entity.position).toEqual(newPos)
  expect(oldEntity.valid).toBe(false)
})

describe("onFlush()", () => {
  let content: ProjectContent
  let mutator: ContentMutator
  before_each(() => {
    content = project.content
    mutator = project.mutator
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
    project.mutator.transaction(fn)
  }
  const { circuit_red } = defines.wire_connector_id
  function getWire(from: ProjectEntity, to: ProjectEntity): ProjectWireConnection {
    return { fromEntity: from, toEntity: to, fromId: circuit_red, toId: circuit_red }
  }
  /** Adds `entity` with a wire that is not in the world, to tell in which stages its wires are updated. */
  function addWithMissingWires(): void {
    const neighbor = newProjectEntity(neighborValue, neighborPos, 0, 1)
    transaction(() => {
      mutator.addEntity(neighbor)
      mutator.addEntity(entity)
      mutator.addWireConnection(getWire(entity, neighbor))
    })
    for (const stage of getWiredStages(entity)) {
      wp().getWorldEntity(entity, stage)!.get_wire_connector(circuit_red, false)!.disconnect_all()
    }
    expect(getWiredStages(entity)).toEqual([])
  }
  function getWiredStages(entity: ProjectEntity): StageNumber[] {
    return [1, 2, 3, 4].filter((stage) => {
      const connector = wp().getWorldEntity(entity, stage)?.get_wire_connector(circuit_red, false)
      return connector != nil && connector.connection_count > 0
    })
  }
  function stagesWithHighlight(entity: ProjectEntity, type: keyof HighlightTypes): StageNumber[] {
    return [1, 2, 3, 4].filter((stage) => wp().entityStorage.get(entity, type, stage) != nil)
  }
  function setStackSize(stage: StageNumber, value: number): void {
    mutator.setEntityProp(entity, stage, "override_stack_size", value)
  }
  /** Marks world entities, to tell which stages are updated. */
  function setWorldStackSizes(value: number): void {
    for (const stage of $range(1, 4)) wp().getWorldEntity(entity, stage)!.inserter_stack_size_override = value
  }
  function getWorldStackSizes(): number[] {
    return [1, 2, 3, 4].map((stage) => wp().getWorldEntity(entity, stage)!.inserter_stack_size_override)
  }

  test("deleted: destroys its world objects at the end", () => {
    mutator.addEntity(entity)
    setStackSize(3, 3)
    expect(stagesWithHighlight(entity, "configChangedHighlight")).toEqual([3])
    transaction(() => {
      mutator.deleteEntity(entity)
      assertEntityCorrect(1)
    })
    for (const stage of $range(1, 4)) assertNothingPresent(stage)
    expect(stagesWithHighlight(entity, "configChangedHighlight")).toEqual([])
  })

  test("added: builds all stages up to the last and updates their wires, at the end", () => {
    const mut = entity._asMut()
    mut.setFirstStage(2)
    mut.setLastStage(3)
    const neighbor = newProjectEntity(neighborValue, neighborPos, 0, 1)
    mutator.addEntity(neighbor)
    for (const each of [entity, neighbor]) each._asMut().addOneWayWireConnection(getWire(entity, neighbor))
    transaction(() => {
      mutator.addEntity(entity)
      assertNothingPresent(2)
    })
    assertHasPreview(1)
    assertEntityCorrect(2)
    assertEntityCorrect(3)
    assertNothingPresent(4)
    expect(stagesWithHighlight(entity, "stageDeleteHighlight")).toEqual([3])
    expect(getWiredStages(entity)).toEqual([2, 3])
  })

  test("added: shows an error where it can't be built", () => {
    surfaces[3 - 1].create_entity({ name: "stone-wall", position: entity.position })
    mutator.addEntity(entity)
    expect(wp().hasErrorAt(entity, 3)).toBe(true)
    expect(findPreviewEntity(3)).toBeAny()
    expect(stagesWithHighlight(entity, "errorOutline")).toEqual([3])
  })

  test("last stage raised: builds only the new stages, and updates their wires", () => {
    entity._asMut().setLastStage(2)
    addWithMissingWires()
    wp().getWorldEntity(entity, 1)!.inserter_stack_size_override = 9
    mutator.setEntityLastStage(entity, 3)
    expect(wp().getWorldEntity(entity, 1)!.inserter_stack_size_override).toBe(9)
    assertEntityCorrect(3)
    assertNothingPresent(4)
    expect(getWiredStages(entity)).toEqual([3])
    expect(stagesWithHighlight(entity, "stageDeleteHighlight")).toEqual([3])
  })

  test.each<[string, StageNumber | nil]>([
    ["4", 4],
    ["none", nil],
  ])("last stage lowered from %s: destroys the stages past it", (_, oldLastStage) => {
    entity._asMut().setLastStage(oldLastStage)
    mutator.addEntity(entity)
    setWorldStackSizes(9)
    mutator.setEntityLastStage(entity, 2)
    for (const stage of $range(1, 2)) {
      expect(wp().getWorldEntity(entity, stage)!.inserter_stack_size_override).toBe(9)
    }
    assertNothingPresent(3)
    assertNothingPresent(4)
    expect(stagesWithHighlight(entity, "stageDeleteHighlight")).toEqual([2])
  })

  test("last stage lowered then raised in one transaction: rebuilds only from the old last stage", () => {
    entity._asMut().setLastStage(3)
    addWithMissingWires()
    const oldEntity = wp().getWorldEntity(entity, 3)!
    transaction(() => {
      mutator.setEntityLastStage(entity, 2)
      mutator.setEntityLastStage(entity, nil)
    })
    expect(oldEntity.valid).toBe(true)
    for (const stage of $range(1, 4)) assertEntityCorrect(stage)
    expect(getWiredStages(entity)).toEqual([4])
  })

  test("changed: updates from the lowest changed stage, with wires", () => {
    addWithMissingWires()
    setWorldStackSizes(9)
    transaction(() => {
      setStackSize(4, 5)
      setStackSize(3, 3)
      setStackSize(4, 4)
      expect(getWorldStackSizes()).toEqual([9, 9, 9, 9])
    })
    expect(getWorldStackSizes()).toEqual([9, 9, 3, 4])
    expect(getWiredStages(entity)).toEqual([3, 4])
    expect(stagesWithHighlight(entity, "configChangedHighlight")).toEqual([3, 4])
  })

  test("changed below the new stages of a raised last stage: updates all from the changed one", () => {
    entity._asMut().setLastStage(3)
    addWithMissingWires()
    transaction(() => {
      setStackSize(3, 3)
      mutator.setEntityLastStage(entity, 4)
    })
    for (const stage of $range(1, 4)) assertEntityCorrect(stage)
    expect(getWiredStages(entity)).toEqual([3, 4])
  })

  test("wires changed: updates only the wires, in all its stages", () => {
    entity._asMut().setFirstStage(2)
    const other = newProjectEntity({ name: "inserter" }, Pos(2.5, 0.5), origDir, 2)
    mutator.addEntity(entity)
    mutator.addEntity(other)
    wp().getWorldEntity(entity, 2)!.inserter_stack_size_override = 9
    transaction(() => {
      mutator.addWireConnection(getWire(entity, other))
      expect(getWiredStages(entity)).toEqual([])
    })
    expect(wp().getWorldEntity(entity, 2)!.inserter_stack_size_override).toBe(9)
    expect(getWiredStages(entity)).toEqual([2, 3, 4])
    expect(getWiredStages(other)).toEqual([2, 3, 4])
  })

  test("added and deleted in one transaction: builds nothing", () => {
    transaction(() => {
      mutator.addEntity(entity)
      mutator.deleteEntity(entity)
    })
    for (const stage of $range(1, 4)) assertNothingPresent(stage)
  })

  test("deleted and put back in one transaction: keeps its world entities, and updates them", () => {
    addWithMissingWires()
    const oldEntity = wp().getWorldEntity(entity, 1)
    transaction(() => {
      setStackSize(3, 3)
      const record = mutator.deleteEntity(entity)!
      expect(mutator.undo(record)).toBe(true)
    })
    expect(wp().getWorldEntity(entity, 1)).toBe(oldEntity)
    expect(getWorldStackSizes()).toEqual([1, 1, 3, 3])
    expect(getWiredStages(entity)).toEqual([1, 2, 3, 4])
  })

  test("dirty: updates only that stage, with wires and highlights", () => {
    addWithMissingWires()
    setWorldStackSizes(9)
    wp().getWorldEntity(entity, 2)!.destroy()
    project.mutator.markDirty(entity, 2)
    project.mutator.markDirty(entity, 3)
    expect(getWorldStackSizes()).toEqual([9, 1, 1, 9])
    expect(getWiredStages(entity)).toEqual([2, 3])
    expect(stagesWithHighlight(entity, "errorOutline")).toEqual([])
  })

  test("for rebuild: makes the world entity of only that stage again, with wires", () => {
    addWithMissingWires()
    setWorldStackSizes(9)
    const oldEntity = wp().getWorldEntity(entity, 3)!
    project.mutator.markForRebuild(entity, 3)
    expect(oldEntity.valid).toBe(false)
    expect(getWorldStackSizes()).toEqual([9, 9, 1, 9])
    expect(getWiredStages(entity)).toEqual([3])
  })

  test("for rebuild: destroys all of them before it builds the first", () => {
    const other = newProjectEntity({ name: "iron-chest" }, Pos(2.5, 0.5), 0, 1)
    mutator.addEntity(entity)
    mutator.addEntity(other)
    const oldEntities = [entity, other].map((each) => wp().getWorldEntity(each, 2)!)
    onBuilt = () => {
      for (const oldEntity of oldEntities) expect(oldEntity.valid).toBe(false)
      expect(wp().getWorldEntity(other, 2)).toBeNil()
    }
    transaction(() => {
      project.mutator.markForRebuild(entity, 2)
      project.mutator.markForRebuild(other, 2)
    })
    expect(onBuilt).toBeNil()
    for (const each of [entity, other]) expect(wp().getWorldEntity(each, 2)).toBeAny()
  })

  test("dirty, but can't be built: shows a preview with an error, and leaves the other stages alone", () => {
    entity._asMut().applyUpgradeAtStage(2, { name: "fast-inserter" })
    addWithMissingWires()
    setWorldStackSizes(9)
    causeErrorAt(entity, 2)
    assertHasPreview(2)
    expect(findPreviewEntity(2).name).toBe(Prototypes.PreviewEntityPrefix + "fast-inserter")
    expect(stagesWithHighlight(entity, "errorOutline")).toEqual([2])
    for (const stage of [1, 3, 4]) expect(wp().getWorldEntity(entity, stage)!.inserter_stack_size_override).toBe(9)
  })

  describe("a marked stage that is updated anyway", () => {
    test("can't be built: the stages after it still get the change", () => {
      mutator.addEntity(entity)
      // The next update must not use the settings of this one.
      mutator.addEntity(newProjectEntity({ name: "inserter", override_stack_size: 7 }, Pos(2.5, 0.5), 0, 1))
      blockAt(entity, 2)
      transaction(() => {
        setStackSize(2, 2)
        project.mutator.markDirty(entity, 2)
      })
      expect(wp().getWorldEntity(entity, 2)).toBeNil()
      expect(stagesWithHighlight(entity, "errorOutline")).toEqual([2])
      for (const stage of [3, 4]) expect(wp().getWorldEntity(entity, stage)!.inserter_stack_size_override).toBe(2)
    })

    test("for rebuild: is made again with the change", () => {
      mutator.addEntity(entity)
      const oldEntities = [1, 2, 3, 4].map((stage) => wp().getWorldEntity(entity, stage)!)
      transaction(() => {
        setStackSize(2, 2)
        project.mutator.markForRebuild(entity, 3)
      })
      expect(getWorldStackSizes()).toEqual([1, 2, 2, 2])
      expect(oldEntities.map((oldEntity) => oldEntity.valid)).toEqual([true, true, false, true])
    })
  })

  describe("a mark in a stage the entity is not in", () => {
    test.each(["markDirty", "markForRebuild"] as const)("%s", (mark) => {
      const mut = entity._asMut()
      mut.setFirstStage(2)
      mut.setLastStage(3)
      mutator.addEntity(entity)
      transaction(() => {
        project.mutator[mark](entity, 1)
        project.mutator[mark](entity, 4)
      })
      assertHasPreview(1)
      assertEntityCorrect(2)
      assertEntityCorrect(3)
      assertNothingPresent(4)
      expect(stagesWithHighlight(entity, "errorOutline")).toEqual([])
    })
  })

  test.each(["markDirty", "markForRebuild"] as const)("%s, then deleted: only destroys", (mark) => {
    mutator.addEntity(entity)
    transaction(() => {
      project.mutator[mark](entity, 2)
      mutator.deleteEntity(entity)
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
      addWithMissingWires()
      setWorldStackSizes(9)
      wp().getWorldEntity(entity, stage)!.destroy()
    }

    test("updates the adopted entity in place, and leaves the other stages alone", () => {
      addAndClearStage(3)
      const luaEntity = createAt(3, 5)
      transaction(() => {
        project.mutator.adopt(entity, 3, luaEntity)
        expect(wp().getWorldEntity(entity, 3)).toBe(luaEntity)
        expect(luaEntity.inserter_stack_size_override).toBe(5)
      })
      expect(wp().getWorldEntity(entity, 3)).toBe(luaEntity)
      expect(getWorldStackSizes()).toEqual([9, 9, 1, 9])
      expect(luaEntity.minable).toBe(false)
      expect(getWiredStages(entity)).toEqual([3])
    })

    test("does nothing if it was already the world entity", () => {
      mutator.addEntity(entity)
      setWorldStackSizes(9)
      transaction(() => project.mutator.adopt(entity, 3, wp().getWorldEntity(entity, 3)!))
      expect(getWorldStackSizes()).toEqual([9, 9, 9, 9])
    })

    test("with a change below it: updates all from the changed stage", () => {
      addAndClearStage(3)
      transaction(() => {
        project.mutator.adopt(entity, 3, createAt(3, 5))
        setStackSize(2, 2)
      })
      expect(getWorldStackSizes()).toEqual([9, 2, 2, 2])
      expect(getWiredStages(entity)).toEqual([2, 3, 4])
    })

    test("with a change above it: updates both", () => {
      addAndClearStage(2)
      transaction(() => {
        project.mutator.adopt(entity, 2, createAt(2, 5))
        setStackSize(4, 4)
      })
      expect(getWorldStackSizes()).toEqual([9, 1, 9, 4])
      expect(getWiredStages(entity)).toEqual([2, 4])
    })

    test("for an added entity: does not build another one", () => {
      const luaEntity = createAt(2, 5)
      transaction(() => {
        mutator.addEntity(entity)
        project.mutator.adopt(entity, 2, luaEntity)
      })
      expect(wp().getWorldEntity(entity, 2)).toBe(luaEntity)
      expect(getWorldStackSizes()).toEqual([1, 1, 1, 1])
    })

    test("before the first stage: becomes a preview", () => {
      entity._asMut().setFirstStage(3)
      mutator.addEntity(entity)
      const luaEntity = createAt(2, 5)
      transaction(() => project.mutator.adopt(entity, 2, luaEntity))
      expect(luaEntity.valid).toBe(false)
      assertHasPreview(2)
    })

    test("past the last stage: is destroyed", () => {
      entity._asMut().setLastStage(2)
      mutator.addEntity(entity)
      const luaEntity = createAt(3, 5)
      transaction(() => project.mutator.adopt(entity, 3, luaEntity))
      expect(luaEntity.valid).toBe(false)
      assertNothingPresent(3)
    })

    test("then deleted: is destroyed", () => {
      addAndClearStage(3)
      const luaEntity = createAt(3, 5)
      transaction(() => {
        project.mutator.adopt(entity, 3, luaEntity)
        mutator.deleteEntity(entity)
      })
      expect(luaEntity.valid).toBe(false)
      for (const stage of $range(1, 4)) assertNothingPresent(stage)
    })
  })

  test("deleting each entity in a loop over all entities reaches every one", () => {
    for (const x of [0, 1, 2]) mutator.addEntity(newProjectEntity({ name: "iron-chest" }, Pos(x + 0.5, 0.5), 0, 1))
    for (const other of content.allEntities()) mutator.deleteEntity(other)
    expect(content.countNumEntities()).toBe(0)
    expect(findAnyEntity(1)).toBeNil()
  })

  test("destroys before it builds, whichever change came first", () => {
    const lowered = newProjectEntity({ name: "iron-chest" }, Pos(2.5, 0.5), 0, 1)
    mutator.addEntity(entity)
    mutator.addEntity(lowered)
    const replacement1 = newProjectEntity({ name: "stone-wall" }, entity.position, 0, 1)
    const replacement2 = newProjectEntity({ name: "stone-wall" }, lowered.position, 0, 3)
    transaction(() => {
      mutator.addEntity(replacement1)
      mutator.addEntity(replacement2)
      mutator.deleteEntity(entity)
      mutator.setEntityLastStage(lowered, 2)
    })
    for (const stage of $range(1, 4)) expect(wp().hasErrorAt(replacement1, stage)).toBe(false)
    for (const stage of $range(3, 4)) expect(wp().hasErrorAt(replacement2, stage)).toBe(false)
    expect(stagesWithHighlight(replacement1, "errorOutline")).toEqual([])
  })

  describe("a write raised while it builds", () => {
    test("deletes an entity that is still to be built: does not build it", () => {
      const other = newProjectEntity({ name: "iron-chest" }, Pos(2.5, 0.5), 0, 1)
      onBuilt = () => mutator.deleteEntity(other)
      transaction(() => {
        mutator.addEntity(entity)
        mutator.addEntity(other)
      })
      expect(onBuilt).toBeNil()
      assertEntityCorrect(1)
      for (const stage of $range(1, 4)) {
        expect(wp().getWorldOrPreviewEntity(other, stage)).toBeNil()
        expect(surfaces[stage - 1].find_entities_filtered({ position: other.position })).toEqual([])
      }
    })

    test("marks an entity for rebuild: is rebuilt once, before or after its own turn", () => {
      mutator.addEntity(entity)
      const other = newProjectEntity({ name: "iron-chest" }, Pos(2.5, 0.5), 0, 1)
      mutator.addEntity(other)
      const oldEntity = wp().getWorldEntity(other, 2)!
      let rebuilt: LuaEntity | nil
      onBuilt = () => {
        project.mutator.markForRebuild(other, 2)
        rebuilt = wp().getWorldEntity(other, 2)
      }
      transaction(() => {
        project.mutator.markForRebuild(entity, 2)
        project.mutator.markDirty(other, 2)
      })
      expect(oldEntity.valid).toBe(false)
      expect(rebuilt).toBeAny()
      expect(wp().getWorldEntity(other, 2)).toBe(rebuilt)
      expect(surfaces[1].count_entities_filtered({ name: "iron-chest" })).toBe(1)
    })

    test("adds another entity: does not affect the later stages of the first", () => {
      const other = newProjectEntity({ name: "iron-chest" }, Pos(2.5, 0.5), 0, 1)
      onBuilt = () => mutator.addEntity(other)
      mutator.addEntity(entity)
      expect(onBuilt).toBeNil()
      for (const stage of $range(1, 4)) {
        assertEntityCorrect(stage)
        expect(wp().getWorldEntity(other, stage)).toBeAny()
      }
    })

    test("changes an entity: reaches the world", () => {
      mutator.addEntity(entity)
      const other = newProjectEntity({ name: "iron-chest" }, Pos(2.5, 0.5), 0, 1)
      onBuilt = () => setStackSize(3, 3)
      mutator.addEntity(other)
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
    project.mutator.addEntity(middleUg)
    const middleWorldEntity = wp().getWorldEntity(middleUg, 1)!
    assert(middleWorldEntity)

    rightUg = newProjectEntity({ name: "underground-belt", type: "output" }, Pos(1.5, 0.5), defines.direction.east, 1)
    project.mutator.addEntity(rightUg)

    expect(wp().getWorldEntity(rightUg, 1)).toMatchTable({
      underground_belt_neighbour: middleWorldEntity,
    })
  })
  test("deleting an underground belt with an error removes its preview", () => {
    causeErrorAt(middleUg, 1)
    expect(wp().getWorldOrPreviewEntity(middleUg, 1)).toBeAny()
    project.mutator.deleteEntity(middleUg)
    expect(wp().getWorldOrPreviewEntity(middleUg, 1)).toBeNil()
  })
  test("bug: deleteWorldEntities() on underground belt does not crash if is preview", () => {
    project.mutator.deleteEntity(middleUg)
    expect(wp().getWorldEntity(rightUg, 1)).toMatchTable({
      underground_belt_neighbour: leftWorldEntity,
    })
    // Connecting to it flips the belt, which is then flipped back, as the neighbour is not in the project.
    expect(wp().hasErrorAt(rightUg, 1)).toBe(false)
    expect(wp().entityStorage.get(rightUg, "errorOutline", 1)).toBeNil()
  })
  test("deleting both ends in one transaction destroys both", () => {
    project.mutator.transaction(() => {
      project.mutator.deleteEntity(middleUg)
      project.mutator.deleteEntity(rightUg)
    })
    for (const ug of [middleUg, rightUg]) {
      for (const stage of $range(1, 4)) expect(wp().getWorldOrPreviewEntity(ug, stage)).toBeNil()
      expect(wp().entityStorage.get(ug, "errorOutline", 1)).toBeNil()
    }
  })
  test("deleting one end and rotating the other in one transaction leaves no error", () => {
    project.mutator.transaction(() => {
      project.mutator.deleteEntity(middleUg)
      project.mutator.setEntityDirection(rightUg, defines.direction.west)
      project.mutator.setTypeProperty(rightUg, "input")
    })
    expect(wp().hasErrorAt(rightUg, 1)).toBe(false)
    expect(wp().entityStorage.get(rightUg, "errorOutline", 1)).toBeNil()
  })
})

describe("onFlush() with connected underground belts", () => {
  const { east, west } = defines.direction
  type Belt = ProjectEntity<UndergroundBeltEntity>

  before_each(() => {
    const realProject = createProject("test", 4)
    const { surfaces, settings, content } = realProject
    const { mutator, worldPresentation } = getProjectServices(realProject)
    project = {
      surfaces,
      settings,
      content,
      mutator,
      worldPresentation,
    }
  })
  after_each(() => {
    _deleteAllProjects()
  })

  function addBelt(x: number, type: "input" | "output"): Belt {
    const belt = newProjectEntity<UndergroundBeltEntity>({ name: "underground-belt", type }, Pos(x, 0.5), east, 1)
    project.mutator.addEntity(belt)
    return belt
  }
  function flipInContent(belt: Belt): void {
    project.mutator.setEntityDirection(belt, belt.direction == east ? west : east)
    project.mutator.setTypeProperty(belt, belt.firstValue.type == "input" ? "output" : "input")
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
    expect(neighbor).toBeAny()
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

    test.each([
      { label: "left belt first", reversed: false },
      { label: "right belt first", reversed: true },
    ])("rotated and upgraded, $label", ({ reversed }) => {
      project.mutator.transaction(() => {
        for (const belt of reversed ? [right, left] : [left, right]) {
          flipInContent(belt)
          project.mutator.applyEntityUpgrade(belt, 1, { name: "fast-underground-belt" })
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

    test.each([
      { label: "left belt first", reversed: false },
      { label: "right belt first", reversed: true },
    ])("both dirty and wrong in the world, $label", ({ reversed }) => {
      flipInWorld(left, 2)
      expect(wp().hasErrorAt(right, 2)).toBe(true)
      project.mutator.transaction(() => {
        for (const belt of reversed ? [right, left] : [left, right]) project.mutator.markDirty(belt, 2)
      })
      expect(stagesWithError(left)).toEqual([])
      expect(stagesWithError(right)).toEqual([])
    })

    test("only one end changed in the content: shows an error there, and leaves the other end alone", () => {
      const rightWorldEntity = wp().getWorldEntity(right, 1)
      project.mutator.transaction(() => flipInContent(left))
      expect(stagesWithError(left)).toEqual([1, 2, 3, 4])
      expect(stagesWithError(right)).toEqual([])
      expect(wp().getWorldEntity(right, 1)).toEqual(rightWorldEntity)
    })

    test("deleting the end that kept the other from being flipped", () => {
      project.mutator.transaction(() => flipInContent(left))
      expect(stagesWithError(left)).toEqual([1, 2, 3, 4])
      project.mutator.deleteEntity(right)
      expect(stagesWithError(left)).toEqual([])
    })

    test("a dirty end that is gone from the world: is built, and its pair is flipped back", () => {
      wp().getWorldEntity(left, 2)!.destroy()
      flipInWorld(right, 2)
      project.mutator.markDirty(left, 2)
      expectConnected(left, right, 2)
      expect(stagesWithError(left)).toEqual([])
      expect(stagesWithError(right)).toEqual([])
    })

    test("a dirty end that can't be built: its pair is flipped back", () => {
      blockAt(left, 2)
      flipInWorld(right, 2)
      project.mutator.markDirty(left, 2)
      expect(stagesWithError(left)).toEqual([2])
      expect(stagesWithError(right)).toEqual([])
    })

    test.each([
      { label: "in separate transactions", inOneTransaction: false },
      { label: "in one transaction", inOneTransaction: true },
    ])("both ends can't be built, $label", ({ inOneTransaction }) => {
      for (const belt of [left, right]) blockAt(belt, 2)
      const markBoth = () => {
        for (const belt of [left, right]) project.mutator.markDirty(belt, 2)
      }
      if (inOneTransaction) project.mutator.transaction(markBoth)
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
      blockAt(middle, 2)
      project.mutator.markDirty(middle, 2)
      expect(findUndergroundPair(project.content, left, 2)).toBe(middle)
      expectConnected(left, right, 2)
    })

    test("is flipped along with a dirty belt, and shows an error", () => {
      project.mutator.transaction(() => {
        flipInContent(left)
        flipInContent(middle)
      })
      expect(stagesWithError(left)).toEqual([2])
      expect(stagesWithError(right)).toEqual([])

      project.mutator.markDirty(left, 2)
      expect(stagesWithError(left)).toEqual([])
      expect(stagesWithError(right)).toEqual([2])
    })

    test("is flipped back along with the belt", () => {
      flipInWorld(left, 2)
      expect(wp().hasErrorAt(right, 2)).toBe(true)
      project.mutator.markDirty(left, 2)
      expect(stagesWithError(left)).toEqual([])
      expect(stagesWithError(right)).toEqual([])
    })
  })

  test("a belt that is connected to another when its neighbour ends there shows if that flips it", () => {
    const left = addBelt(0.5, "input")
    const middle = addBelt(1.5, "output")
    const right = addBelt(2.5, "output")
    project.mutator.transaction(() => {
      flipInContent(left)
      flipInContent(middle)
    })
    project.mutator.setEntityLastStage(middle, 2)
    expectConnected(left, middle, 2)
    expectConnected(left, right, 3)
    expect([...stagesWithError(left), ...stagesWithError(right)]).toEqual([3, 4])
  })
})

test("resetStage(), then marking all as dirty, rebuilds a stage", () => {
  const entity1 = newProjectEntity({ name: "transport-belt" }, Pos(0, 0), 0, 1)
  const entity2 = newProjectEntity({ name: "iron-chest" }, Pos(1, 1), 0, 2)
  const entity3 = newProjectEntity({ name: "iron-chest" }, Pos(1, 1), 0, 2)
  project.mutator.addEntity(entity1)
  project.mutator.addEntity(entity2)
  project.mutator.addEntity(entity3)

  project.mutator.setTileAtStage(Pos(0, 0), 1, "concrete")

  const surface = project.surfaces.getSurface(2)!
  const chest = surface.create_entity({
    name: "iron-chest",
    position: Pos(0, 0),
  })!

  wp().resetStage(2)
  project.mutator.transaction(() => {
    for (const entity of project.content.allEntities()) project.mutator.markDirty(entity, 2)
  })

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
    game.surfaces[1].find_entities().forEach((e) => e.destroy())
    entity1 = newProjectEntity({ name: "arithmetic-combinator" }, Pos(5.5, 6), 0, 1)
    entity2 = newProjectEntity({ name: "arithmetic-combinator" }, Pos(5.5, 8), 0, 1)
    project.mutator.addEntity(entity1)
    project.mutator.addEntity(entity2)
  })

  function getWorldEntities() {
    const luaEntity1 = wp().getWorldEntity(entity1, 1)!
    const luaEntity2 = wp().getWorldEntity(entity2, 1)!
    return { luaEntity1, luaEntity2 }
  }

  function addWireToProject() {
    project.mutator.addWireConnection({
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

  test("adding two wired entities in one transaction connects them", () => {
    project.mutator.deleteEntity(entity1)
    project.mutator.deleteEntity(entity2)
    project.mutator.transaction(() => {
      project.mutator.addEntity(entity1)
      project.mutator.addEntity(entity2)
      addWireToProject()
    })
    assertSingleWire(getWorldEntities())
  })
  test("deleting an entity in a transaction removes its wires from the other end", () => {
    addWireToProject()
    const { luaEntity2 } = getWorldEntities()
    project.mutator.transaction(() => project.mutator.deleteEntity(entity1))
    assertNoConnections(luaEntity2)
  })
  test("deleting an entity and putting it back in one transaction restores its wires", () => {
    addWireToProject()
    const entities = getWorldEntities()
    project.mutator.transaction(() => {
      const record = project.mutator.deleteEntity(entity1)!
      expect(project.mutator.undo(record)).toBe(true)
    })
    expect(getWorldEntities()).toEqual(entities)
    assertSingleWire(entities)
  })
  test("deleting an entity and putting it back without its wires removes them from the world", () => {
    addWireToProject()
    const { luaEntity1, luaEntity2 } = getWorldEntities()
    project.mutator.transaction(() => {
      project.mutator.deleteEntity(entity1)
      project.mutator.addEntity(entity1)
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
  describe("tiles", () => {
    const position = { x: 0, y: 0 }
    const tileIn = (stage: StageNumber) => project.surfaces.getSurface(stage)!.get_tile(0, 0).name
    const contentTileIn = (stage: StageNumber) => project.content.tiles.get(0, 0)?.getTileAtStage(stage)
    function setWorldTiles(name: string): void {
      for (const stage of $range(1, 4)) {
        project.surfaces.getSurface(stage)!.set_tiles([{ position, name }], true, false)
      }
    }
    const buildChest = (stage: StageNumber) =>
      assert(project.surfaces.getSurface(stage)!.create_entity({ name: "iron-chest", position: { x: 0.5, y: 0.5 } }))

    before_each(() => setWorldTiles("lab-white"))

    test("updates the tile from the changed stage", () => {
      project.mutator.setTileAtStage(position, 2, "concrete")
      expect([1, 2, 3].map((stage) => tileIn(stage))).toEqual(["lab-white", "concrete", "concrete"])
    })

    test("updates the world when the transaction ends", () => {
      project.mutator.transaction(() => {
        project.mutator.setTileAtStage(position, 2, "concrete")
        expect(tileIn(2)).toBe("lab-white")
      })
      expect(tileIn(2)).toBe("concrete")
    })

    test("resets to the default tile", () => {
      project.mutator.setTileAtStage(position, 2, "concrete")
      project.mutator.setTileAtStage(position, 4, nil)
      expect([2, 3].map((stage) => tileIn(stage))).toEqual(["concrete", "concrete"])
      expect(tileIn(4)).not.toBe("concrete")
    })

    test("resetStage() updates the tile in only that stage", () => {
      project.mutator.setTileAtStage(position, 2, "concrete")
      setWorldTiles("lab-white")
      wp().resetStage(2)
      expect([1, 2, 3, 4].map((stage) => tileIn(stage))).toEqual(["lab-white", "concrete", "lab-white", "lab-white"])
    })

    test("keeps a tile that an entity blocks in a later stage, in the content too", () => {
      project.mutator.setTileAtStage(position, 1, "concrete")
      buildChest(2)
      project.mutator.setTileAtStage(position, 1, "water")
      expect([1, 2, 3].map((stage) => tileIn(stage))).toEqual(["water", "concrete", "concrete"])
      expect([1, 2, 3].map((stage) => contentTileIn(stage))).toEqual(["water", "concrete", "concrete"])
    })

    test("a blocked tile does not stop changes in later stages of the same transaction", () => {
      project.mutator.setTileAtStage(position, 1, "concrete")
      buildChest(2)
      project.mutator.transaction(() => {
        project.mutator.setTileAtStage(position, 1, "water")
        project.mutator.setTileAtStage(position, 3, "stone-path")
      })
      expect([1, 2, 3, 4].map((stage) => tileIn(stage))).toEqual(["water", "concrete", "stone-path", "stone-path"])
      expect([1, 2, 3, 4].map((stage) => contentTileIn(stage))).toEqual([
        "water",
        "concrete",
        "stone-path",
        "stone-path",
      ])
    })

    test("an entity deleted in the same transaction does not block a tile", () => {
      const chest = newProjectEntity({ name: "iron-chest" }, Pos(0.5, 0.5), 0, 2)
      project.mutator.setTileAtStage(position, 1, "concrete")
      project.mutator.addEntity(chest)
      project.mutator.transaction(() => {
        project.mutator.setTileAtStage(position, 1, "water")
        project.mutator.deleteEntity(chest)
      })
      expect([1, 2, 3].map((stage) => tileIn(stage))).toEqual(["water", "water", "water"])
    })
  })
})
