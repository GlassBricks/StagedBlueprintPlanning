// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { AssemblingMachineEntity, Entity } from "../../../entity/Entity"
import { visitAll } from "../../../lib"
import { ContentMutator } from "../../../project/content/ContentMutator"
import { _assertCorrect, InternalProjectContent, newProjectContent } from "../../../project/content/ProjectContent"
import {
  newProjectEntity,
  ProjectEntity,
  StageDiffsInternal,
  StageNumber,
  StagePropertiesData,
} from "../../../project/content/ProjectEntity"
import { StageDiff } from "../../../project/content/stage-diff"
import {
  ExcludeRecord,
  FirstStageRecord,
  LastStageRecord,
  SettingsRecord,
  UndoRecord,
} from "../../../project/content/undo-record"
import { newNilPlaceholder } from "../../../utils/diff-value"
import { ContentObserver, ObservedContentMutator } from "./ObservedContentMutator"

interface TestEntity extends Entity {
  label?: string
  bar?: number
  filter?: unknown
  condition?: unknown
}

const stages = [1, 2, 3, 4, 5, 6, 7, 8]

let content: InternalProjectContent
let mutator: ContentMutator
let notifications: string[]
let dataWhenNotified: string | nil

before_each(() => {
  content = newProjectContent()
  notifications = []
  function notify(entity: ProjectEntity, notification: string): void {
    notifications.push(notification)
    dataWhenNotified = getStagedData(entity)
  }
  const observer: ContentObserver = {
    onEntityAdded: () => notifications.push("added"),
    onEntityDeleted: () => notifications.push("deleted"),
    onEntityChanged: (entity, fromStage) => notify(entity, `changed from ${fromStage}`),
    onEntityLastStageChanged: (entity, oldLastStage) => notify(entity, `last stage was ${oldLastStage}`),
    onWiresChanged: () => notifications.push("wires"),
    onTileChanged: () => notifications.push("tile"),
  }
  mutator = new ObservedContentMutator(content, observer)
})
after_each(() => {
  _assertCorrect(content)
})

interface EntityOptions {
  name?: string
  lastStage?: StageNumber
  stageDiffs?: StageDiffsInternal<TestEntity>
  stageProperties?: StagePropertiesData
}

function addEntity(
  firstStage: StageNumber,
  firstValue: Partial<TestEntity> = {},
  { name = "assembling-machine-1", lastStage, stageDiffs, stageProperties }: EntityOptions = {},
): ProjectEntity<TestEntity> {
  const entity = newProjectEntity<TestEntity>({ name, ...firstValue }, { x: 0, y: 0 }, 0, firstStage)
  entity.setLastStage(lastStage)
  entity.setStagedData(entity.firstValue, stageDiffs, stageProperties)
  mutator.addEntity(entity)
  return entity
}

/** As a string, which tells an empty table from nil. */
function getStagedData(entity: ProjectEntity<TestEntity>): string {
  return serpent.block({
    firstStage: entity.firstStage,
    lastStage: entity.lastStage,
    firstValue: entity.firstValue,
    stageDiffs: entity.stageDiffs,
    values: stages.map((stage) => entity.getValueAtStage(stage) ?? "none"),
    unstagedValue: entity.getPropertyAllStages("unstagedValue"),
    excludedFromBlueprints: entity.getPropertyAllStages("excludedFromBlueprints"),
  })
}

function getTables(obj: object): LuaSet<object> {
  const tables = new LuaSet<object>()
  visitAll(obj, (value) => {
    if (typeof value == "object") tables.add(value as object)
  })
  return tables
}

/** Not the property values, which can be shared. */
function getTablesChangedInPlace(entity: ProjectEntity): object[] {
  const { firstValue, stageDiffs, stageProperties } = entity._asMut()
  const tables: object[] = [firstValue]
  for (const byStage of [stageDiffs, stageProperties]) {
    if (!byStage) continue
    tables.push(byStage)
    for (const [, value] of pairs(byStage)) tables.push(value)
  }
  return tables
}

function expectSharesOnlyPropertyValues(record: UndoRecord, entity: ProjectEntity): void {
  const recordTables = getTables(record)
  for (const table of getTablesChangedInPlace(entity)) {
    expect(recordTables.has(table)).toBe(false)
  }
}

function moveFirstStage(entity: ProjectEntity, stage: StageNumber): FirstStageRecord {
  const [, record] = mutator.setEntityFirstStage(entity, stage)
  notifications = []
  return assert(record)
}

function moveLastStage(entity: ProjectEntity, stage: StageNumber | nil): LastStageRecord {
  const [, record] = mutator.setEntityLastStage(entity, stage)
  notifications = []
  return assert(record)
}

function expectUndone(record: UndoRecord, entity: ProjectEntity, expectedNotifications: string[]): void {
  notifications = []
  dataWhenNotified = nil
  expect(mutator.undo(record)).toBe(true)
  expect(notifications).toEqual(expectedNotifications)
  if (dataWhenNotified) expect(dataWhenNotified).toBe(getStagedData(entity))
}

function expectRefused(record: UndoRecord, entity: ProjectEntity): void {
  const before = getStagedData(entity)
  const numEntities = content.countNumEntities()
  notifications = []
  expect(mutator.undo(record)).toBe(false)
  expect(getStagedData(entity)).toBe(before)
  expect(content.countNumEntities()).toBe(numEntities)
  expect(notifications).toEqual([])
}

describe("undoing a first stage move", () => {
  /** Once for the move, and once for the fold. */
  const foldRestored = ["changed from 2", "changed from 2"]

  describe("after raising 2 -> 5", () => {
    let entity: ProjectEntity<TestEntity>
    let before: string
    let record: FirstStageRecord
    before_each(() => {
      entity = addEntity(
        2,
        { label: "gear", bar: 1 },
        {
          stageDiffs: {
            3: { label: "pipe", filter: [{ index: 1 }] },
            4: { label: "belt", condition: { count: 4 } },
            5: { filter: newNilPlaceholder() },
            7: { label: "gear", bar: 7 },
          },
          stageProperties: {
            unstagedValue: { 3: { _forTest: [3] }, 5: { _forTest: [5] } },
            excludedFromBlueprints: { 2: true, 6: true },
          },
        },
      )
      before = getStagedData(entity)
      record = moveFirstStage(entity, 5)
    })

    test("the record holds what was folded, and what it overwrote", () => {
      expect(record).toEqual({
        kind: "first-stage",
        epoch: record.epoch,
        entity: entity.id,
        oldStage: 2,
        newStage: 5,
        fold: {
          firstValue: { label: "gear", filter: newNilPlaceholder(), condition: newNilPlaceholder() },
          stageDiffs: {
            3: { label: "pipe", filter: [{ index: 1 }] },
            4: { label: "belt", condition: { count: 4 } },
            5: { filter: newNilPlaceholder() },
          },
          stageProperties: { unstagedValue: { 3: { _forTest: [3] } }, excludedFromBlueprints: { 2: true } },
        },
      })
      const fold = record.fold!
      expect((fold.firstValue as TestEntity).filter).toEqual(newNilPlaceholder())
      expect((fold.stageDiffs[5] as TestEntity).filter).toEqual(newNilPlaceholder())
    })

    test("nothing edited: restores everything", () => {
      expectUndone(record, entity, foldRestored)
      expect(getStagedData(entity)).toBe(before)
    })

    test("a folded property edited: moves back with the edit, without the fold", () => {
      mutator.setEntityProp(entity, 5, "label", "inserter")
      expectUndone(record, entity, ["changed from 2"])
      expect(entity.firstStage).toBe(2)
      expect(entity.firstValue).toEqual({
        name: "assembling-machine-1",
        label: "inserter",
        bar: 1,
        condition: { count: 4 },
      })
      expect(entity.stageDiffs).toEqual({ 7: { label: "gear", bar: 7 } })
      expect(entity.getUnstagedValue(3)).toBeNil()
      expect(entity.isExcludedFromBlueprints(2)).toBe(false)
    })

    test("only another property edited: restores the fold and keeps the edit", () => {
      mutator.setEntityProp(entity, 5, "bar", 2)
      expectUndone(record, entity, foldRestored)
      expect(entity.firstStage).toBe(2)
      expect(entity.firstValue).toEqual({ name: "assembling-machine-1", label: "gear", bar: 2 })
      expect(entity.stageDiffs).toEqual({
        3: { label: "pipe", filter: [{ index: 1 }] },
        4: { label: "belt", condition: { count: 4 } },
        5: { filter: newNilPlaceholder() },
        7: { label: "gear", bar: 7 },
      })
      expect(entity.isExcludedFromBlueprints(2)).toBe(true)
    })

    test("the first stage moved again: moves back to the old stage, without the fold", () => {
      mutator.setEntityFirstStage(entity, 6)
      expectUndone(record, entity, ["changed from 2"])
      expect(entity.firstStage).toBe(2)
      expect(entity.firstValue).toEqual({
        name: "assembling-machine-1",
        label: "belt",
        bar: 1,
        condition: { count: 4 },
      })
      expect(entity.stageDiffs).toEqual({ 7: { label: "gear", bar: 7 } })
      expect(entity.isExcludedFromBlueprints(2)).toBe(false)
    })

    test("an edit in a later stage is not an edit of the fold", () => {
      mutator.setEntityProp(entity, 6, "label", "inserter")
      expectUndone(record, entity, foldRestored)
      expect(entity.getPropAtStage(3, "label")[0]).toBe("pipe")
      expect(entity.getPropAtStage(6, "label")[0]).toBe("inserter")
    })

    test("already back at the old stage: not refused, and changes nothing", () => {
      mutator.setEntityFirstStage(entity, 2)
      const movedBack = getStagedData(entity)
      expectUndone(record, entity, [])
      expect(getStagedData(entity)).toBe(movedBack)
    })

    test("still works after deleting the entity and undoing that", () => {
      const deletion = mutator.deleteEntity(entity)!
      expect(mutator.undo(deletion)).toBe(true)
      expectUndone(record, entity, foldRestored)
      expect(getStagedData(entity)).toBe(before)
    })

    test("the entity and the record share only property values, before or after undo", () => {
      expectSharesOnlyPropertyValues(record, entity)
      const recordBefore = serpent.block(record)
      expectUndone(record, entity, foldRestored)
      expectSharesOnlyPropertyValues(record, entity)

      mutator.setEntityProp(entity, 3, "label", "inserter")
      mutator.setEntityUnstagedValue(entity, 3, nil)
      expect(serpent.block(record)).toBe(recordBefore)
    })

    test("refuses if the entity is gone", () => {
      mutator.deleteEntity(entity)
      expectRefused(record, entity)
      expect(content.hasEntity(entity)).toBe(false)
    })

    test("refuses if another entity is now in the old stages", () => {
      addEntity(3, {}, { name: "assembling-machine-2", lastStage: 4 })
      expectRefused(record, entity)
    })

    test.each(["insertStage", "mergeStage", "discardStage"] as const)("refuses a record from before %s", (method) => {
      mutator[method](8)
      expectRefused(record, entity)
    })
  })

  test("refuses to move past the last stage", () => {
    const entity = addEntity(5)
    const record = moveFirstStage(entity, 2)
    mutator.setEntityLastStage(entity, 3)
    expectRefused(record, entity)
  })

  test("after lowering 5 -> 2: moves back up, with no fold to restore", () => {
    const entity = addEntity(5, { label: "gear" }, { stageDiffs: { 6: { label: "pipe" } } })
    const before = getStagedData(entity)
    const record = moveFirstStage(entity, 2)
    expect(record.fold).toBeNil()
    expectUndone(record, entity, ["changed from 2"])
    expect(getStagedData(entity)).toBe(before)
  })

  test.each<[string, AssemblingMachineEntity]>([
    ["no recipe", { name: "assembling-machine-2" }],
    ["another recipe", { name: "assembling-machine-2", recipe: "iron-stick", recipe_quality: "normal" }],
  ])("after folding a recipe and its quality over %s: restores both", (_, firstValue) => {
    const entity = addEntity(2, firstValue, {
      stageDiffs: { 3: { recipe: "copper-cable", recipe_quality: "legendary" } as StageDiff<Entity> },
    })
    const before = getStagedData(entity)
    const record = moveFirstStage(entity, 3)
    expect(entity.stageDiffs).toBeNil()
    expectUndone(record, entity, foldRestored)
    expect(getStagedData(entity)).toBe(before)
  })

  test("after raising an entity with only stage properties: restores them", () => {
    const entity = addEntity(2, {}, { stageProperties: { excludedFromBlueprints: { 2: true, 3: true, 5: true } } })
    const before = getStagedData(entity)
    const record = moveFirstStage(entity, 5)
    expect(entity.getPropertyAllStages("excludedFromBlueprints")).toEqual({ 5: true })
    expectUndone(record, entity, foldRestored)
    expect(getStagedData(entity)).toBe(before)
    expect(entity.hasStageDiff()).toBe(false)
  })

  test("removing a property that the fold set to an empty table is an edit", () => {
    const entity = addEntity(2, {}, { stageDiffs: { 3: { filter: {} } } })
    const record = moveFirstStage(entity, 5)
    mutator.setEntityProp(entity, 5, "filter", nil)
    expectUndone(record, entity, ["changed from 2"])
    expect(entity.getValueAtStage(5)).toEqual({ name: "assembling-machine-1" })
  })

  test("setting a property that the fold removed to an empty table is an edit", () => {
    const entity = addEntity(2, { filter: 1 }, { stageDiffs: { 3: { filter: newNilPlaceholder() } } })
    const record = moveFirstStage(entity, 5)
    mutator.setEntityProp(entity, 5, "filter", {})
    expectUndone(record, entity, ["changed from 2"])
    expect(entity.firstValue.filter).toEqual({})
    expect(entity.hasStageDiff()).toBe(false)
  })

  test("a vehicle moves both stages back, with its stage properties", () => {
    const car = addEntity(2, {}, { name: "car", stageProperties: { excludedFromBlueprints: { 2: true } } })
    const before = getStagedData(car)
    const record = moveFirstStage(car, 5)
    expect(car.isExcludedFromBlueprints(5)).toBe(false)
    expectUndone(record, car, ["changed from 2", "last stage was 5", "changed from 2"])
    expect(car.firstStage).toBe(2)
    expect(car.lastStage).toBe(2)
    expect(getStagedData(car)).toBe(before)
  })
})

describe("undoing a last stage change", () => {
  describe.each<[string, StageNumber | nil]>([
    ["7", 7],
    ["none", nil],
  ])("after lowering %s -> 4", (_, oldLastStage) => {
    let entity: ProjectEntity<TestEntity>
    let before: string
    let record: LastStageRecord
    const expectedNotifications = ["last stage was 4", "changed from 5"]
    before_each(() => {
      entity = addEntity(
        2,
        { label: "gear", filter: 1 },
        {
          lastStage: oldLastStage,
          stageDiffs: {
            3: { label: "pipe" },
            5: { label: "belt", condition: { count: 5 } },
            6: { filter: newNilPlaceholder() },
          },
          stageProperties: {
            unstagedValue: { 4: { _forTest: [4] }, 5: { _forTest: [5] } },
            excludedFromBlueprints: { 2: true, 6: true },
          },
        },
      )
      before = getStagedData(entity)
      record = moveLastStage(entity, 4)
    })

    test("the record holds what was dropped", () => {
      expect(record).toEqual({
        kind: "last-stage",
        epoch: record.epoch,
        entity: entity.id,
        oldLastStage,
        newLastStage: 4,
        dropped: {
          stageDiffs: { 5: { label: "belt", condition: { count: 5 } }, 6: { filter: newNilPlaceholder() } },
          stageProperties: { unstagedValue: { 5: { _forTest: [5] } }, excludedFromBlueprints: { 6: true } },
        },
      })
      expect((record.dropped!.stageDiffs![6] as TestEntity).filter).toEqual(newNilPlaceholder())
    })

    test("nothing edited: restores everything", () => {
      expectUndone(record, entity, expectedNotifications)
      expect(getStagedData(entity)).toBe(before)
    })

    test("a dropped property edited in a lower stage: restores the later stages and keeps the edit", () => {
      mutator.setEntityProp(entity, 4, "label", "inserter")
      expectUndone(record, entity, expectedNotifications)
      expect(entity.stageDiffs).toEqual({
        3: { label: "pipe" },
        4: { label: "inserter" },
        5: { label: "belt", condition: { count: 5 } },
        6: { filter: newNilPlaceholder() },
      })
    })

    test("a dropped diff made redundant by an edit is not restored", () => {
      mutator.setEntityProp(entity, 3, "label", "belt")
      mutator.setEntityProp(entity, 4, "filter", nil)
      expectUndone(record, entity, expectedNotifications)
      expect(entity.lastStage).toBe(oldLastStage)
      expect(entity.stageDiffs).toEqual({
        3: { label: "belt" },
        4: { filter: newNilPlaceholder() },
        5: { condition: { count: 5 } },
      })
      expect(entity.getUnstagedValue(5)).toEqual({ _forTest: [5] })
      expect(entity.isExcludedFromBlueprints(6)).toBe(true)
    })

    test("a property set to an empty table does not make its dropped removal redundant", () => {
      mutator.setEntityProp(entity, 4, "filter", {})
      expectUndone(record, entity, expectedNotifications)
      expect(entity.getValueAtStage(5)!.filter).toEqual({})
      expect(entity.getValueAtStage(6)!.filter).toBeNil()
    })

    test("the last stage moved again: moves back to the old last stage, without the dropped data", () => {
      mutator.setEntityLastStage(entity, 5)
      expectUndone(record, entity, ["last stage was 5"])
      expect(entity.lastStage).toBe(oldLastStage)
      expect(entity.stageDiffs).toEqual({ 3: { label: "pipe" } })
      expect(entity.isExcludedFromBlueprints(6)).toBe(false)
    })

    test("already back at the old last stage: not refused, and changes nothing", () => {
      mutator.setEntityLastStage(entity, oldLastStage)
      const movedBack = getStagedData(entity)
      expectUndone(record, entity, [])
      expect(getStagedData(entity)).toBe(movedBack)
    })

    test("the entity and the record share only property values, before or after undo", () => {
      expectSharesOnlyPropertyValues(record, entity)
      const recordBefore = serpent.block(record)
      mutator.setEntityProp(entity, 3, "label", "belt")
      expectUndone(record, entity, expectedNotifications)
      expectSharesOnlyPropertyValues(record, entity)

      mutator.setEntityProp(entity, 6, "filter", 6)
      mutator.setEntityUnstagedValue(entity, 5, nil)
      expect(serpent.block(record)).toBe(recordBefore)
    })

    test("refuses if the entity is gone", () => {
      mutator.deleteEntity(entity)
      expectRefused(record, entity)
      expect(content.hasEntity(entity)).toBe(false)
    })

    test("refuses if another entity is now in the old stages", () => {
      addEntity(6, {}, { name: "assembling-machine-2" })
      expectRefused(record, entity)
    })

    test.each(["insertStage", "mergeStage", "discardStage"] as const)("refuses a record from before %s", (method) => {
      mutator[method](8)
      expectRefused(record, entity)
    })
  })

  test("after raising 3 -> 6: moves back down, with nothing dropped to restore", () => {
    const entity = addEntity(2, { label: "gear" }, { lastStage: 3, stageDiffs: { 3: { label: "pipe" } } })
    const before = getStagedData(entity)
    const record = moveLastStage(entity, 6)
    expect(record.dropped).toBeNil()
    expectUndone(record, entity, ["last stage was 6"])
    expect(getStagedData(entity)).toBe(before)
  })

  test("refuses to move before the first stage", () => {
    const entity = addEntity(2, {}, { lastStage: 3 })
    const record = moveLastStage(entity, 6)
    mutator.setEntityFirstStage(entity, 5)
    expectRefused(record, entity)
  })

  test("after dropping only stage properties: restores them", () => {
    const entity = addEntity(2, {}, { stageProperties: { excludedFromBlueprints: { 3: true, 5: true } } })
    const before = getStagedData(entity)
    const record = moveLastStage(entity, 4)
    expect(entity.getPropertyAllStages("excludedFromBlueprints")).toEqual({ 3: true })
    expectUndone(record, entity, ["last stage was 4", "changed from 5"])
    expect(getStagedData(entity)).toBe(before)
    expect(entity.hasStageDiff()).toBe(false)
  })
})

describe("undoing an exclusion from blueprints", () => {
  function setExcluded(entity: ProjectEntity, stage: StageNumber, excluded: boolean): ExcludeRecord {
    return assert(mutator.setEntityExcludedFromBlueprints(entity, stage, excluded))
  }

  describe.each<[string, boolean]>([
    ["excluding", true],
    ["cancelling", false],
  ])("after %s", (_, excluded) => {
    let entity: ProjectEntity<TestEntity>
    let before: string
    let record: ExcludeRecord
    before_each(() => {
      const excludedStages: Record<StageNumber, true> = excluded ? { 2: true } : { 2: true, 4: true }
      entity = addEntity(2, {}, { lastStage: 6, stageProperties: { excludedFromBlueprints: excludedStages } })
      before = getStagedData(entity)
      record = setExcluded(entity, 4, excluded)
    })

    test("the record holds whether it was excluded", () => {
      expect(record).toEqual({
        kind: "exclude",
        epoch: record.epoch,
        entity: entity.id,
        stage: 4,
        wasExcluded: !excluded,
      })
    })

    test("restores the exclusions", () => {
      expect(entity.isExcludedFromBlueprints(4)).toBe(excluded)
      expectUndone(record, entity, ["changed from 4"])
      expect(getStagedData(entity)).toBe(before)
    })

    test("setting it again changes nothing, and makes no record", () => {
      notifications = []
      expect(mutator.setEntityExcludedFromBlueprints(entity, 4, excluded)).toBeNil()
      expect(notifications).toEqual([])
    })

    test("already changed back: not refused, and changes nothing", () => {
      setExcluded(entity, 4, !excluded)
      expectUndone(record, entity, [])
      expect(getStagedData(entity)).toBe(before)
    })

    test("works at the first and last stages", () => {
      moveFirstStage(entity, 4)
      moveLastStage(entity, 4)
      expectUndone(record, entity, ["changed from 4"])
      expect(entity.isExcludedFromBlueprints(4)).toBe(!excluded)
    })

    test("refuses if the entity now starts after that stage", () => {
      moveFirstStage(entity, 5)
      expectRefused(record, entity)
    })

    test("refuses if the entity now ends before that stage", () => {
      moveLastStage(entity, 3)
      expectRefused(record, entity)
    })

    test("refuses if the entity is gone", () => {
      mutator.deleteEntity(entity)
      expectRefused(record, entity)
    })

    test.each(["insertStage", "mergeStage", "discardStage"] as const)("refuses a record from before %s", (method) => {
      mutator[method](8)
      expectRefused(record, entity)
    })
  })

  test.each([1, 5])("nothing changes, and there is no record, in stage %d where the entity is not", (stage) => {
    const entity = addEntity(2, {}, { lastStage: 4 })
    notifications = []
    expect(mutator.setEntityExcludedFromBlueprints(entity, stage, true)).toBeNil()
    expect(entity.isExcludedFromBlueprints(stage)).toBe(false)
    expect(notifications).toEqual([])
  })
})

describe("undoing a settings edit", () => {
  let entity: ProjectEntity<TestEntity>
  let before: string
  before_each(() => {
    entity = addEntity(
      1,
      { label: "gear", bar: 1 },
      {
        lastStage: 7,
        stageDiffs: {
          3: { label: "pipe", bar: newNilPlaceholder(), filter: [{ index: 1 }] },
          5: { label: "gear", condition: { count: 5 } },
        },
      },
    )
    before = getStagedData(entity)
  })

  describe.each<{ label: string; fromStage: StageNumber; edit: () => SettingsRecord | nil }>([
    { label: "resetting a property", fromStage: 3, edit: () => mutator.resetEntityProp(entity, 3, "label") },
    { label: "resetting a property to nil", fromStage: 3, edit: () => mutator.resetEntityProp(entity, 3, "filter") },
    { label: "resetting all", fromStage: 3, edit: () => mutator.resetEntityValue(entity, 3) },
    {
      label: "moving a property to the first stage",
      fromStage: 1,
      edit: () => mutator.moveEntityPropDown(entity, 3, "label"),
    },
    { label: "moving a removed property down", fromStage: 1, edit: () => mutator.moveEntityPropDown(entity, 3, "bar") },
    {
      label: "moving a property to a stage without a diff of it",
      fromStage: 3,
      edit: () => mutator.moveEntityPropDown(entity, 5, "condition"),
    },
    {
      label: "moving a property that makes both diffs redundant",
      fromStage: 3,
      edit: () => mutator.moveEntityPropDown(entity, 5, "label"),
    },
    { label: "moving all to the first stage", fromStage: 1, edit: () => mutator.moveEntityValueDown(entity, 3) },
    { label: "moving all to an earlier diff", fromStage: 3, edit: () => mutator.moveEntityValueDown(entity, 5) },
  ])("after $label", ({ fromStage, edit }) => {
    let record: SettingsRecord
    before_each(() => {
      record = assert(edit())
    })

    test("restores everything", () => {
      expect(getStagedData(entity)).not.toBe(before)
      expectUndone(record, entity, [`changed from ${fromStage}`])
      expect(getStagedData(entity)).toBe(before)
    })

    test("the entity and the record share only property values, before or after undo", () => {
      expectSharesOnlyPropertyValues(record, entity)
      const recordBefore = serpent.block(record)
      expectUndone(record, entity, [`changed from ${fromStage}`])
      expectSharesOnlyPropertyValues(record, entity)

      mutator.setEntityProp(entity, 3, "label", "inserter")
      mutator.setEntityProp(entity, 3, "filter", 6)
      expect(serpent.block(record)).toBe(recordBefore)
    })
  })

  test("the record holds only what changed, and the later diff that became redundant", () => {
    const record = mutator.resetEntityProp(entity, 3, "label")!
    expect(record).toEqual({
      kind: "settings",
      epoch: record.epoch,
      entity: entity.id,
      stage: 3,
      oldValue: { label: "pipe" },
      newValue: { label: "gear" },
      dropped: { 5: { label: "gear" } },
    })
  })

  test("keeps an edit of another property", () => {
    const record = mutator.resetEntityProp(entity, 3, "label")!
    mutator.setEntityProp(entity, 3, "bar", 3)
    expectUndone(record, entity, ["changed from 3"])
    expect(entity.stageDiffs).toEqual({
      3: { label: "pipe", bar: 3, filter: [{ index: 1 }] },
      5: { label: "gear", condition: { count: 5 } },
    })
  })

  test("keeps an edit in a later stage, where a diff was dropped", () => {
    const record = mutator.resetEntityProp(entity, 3, "label")!
    mutator.setEntityProp(entity, 5, "label", "belt")
    expectUndone(record, entity, ["changed from 3"])
    expect(entity.getPropAtStage(3, "label")[0]).toBe("pipe")
    expect(entity.getPropAtStage(5, "label")[0]).toBe("belt")
  })

  test("does not restore a dropped diff past the new last stage", () => {
    const record = mutator.resetEntityProp(entity, 3, "label")!
    moveLastStage(entity, 4)
    expectUndone(record, entity, ["changed from 3"])
    expect(entity.stageDiffs).toEqual({ 3: { label: "pipe", bar: newNilPlaceholder(), filter: [{ index: 1 }] } })
  })

  test("restores a recipe and its quality together", () => {
    const assembler = addEntity(1, { recipe: "iron-stick", recipe_quality: "normal" } as Partial<TestEntity>, {
      name: "assembling-machine-2",
      stageDiffs: {
        3: { recipe: "iron-stick", recipe_quality: "legendary" } as StageDiff<Entity>,
        5: { recipe: "iron-stick", recipe_quality: "normal" } as StageDiff<Entity>,
      },
    })
    const assemblerBefore = getStagedData(assembler)
    const record = mutator.resetEntityProp(assembler as ProjectEntity<AssemblingMachineEntity>, 3, "recipe")!
    expect(assembler.hasStageDiff()).toBe(false)
    expectUndone(record, assembler, ["changed from 3"])
    expect(getStagedData(assembler)).toBe(assemblerBefore)
  })

  test("refuses if the property was edited since", () => {
    const record = mutator.resetEntityProp(entity, 3, "label")!
    mutator.setEntityProp(entity, 3, "label", "belt")
    expectRefused(record, entity)
  })

  test("refuses if the entity is no longer in that stage", () => {
    const record = mutator.resetEntityProp(entity, 3, "label")!
    moveFirstStage(entity, 4)
    expectRefused(record, entity)
  })

  test("refuses if the entity is gone", () => {
    const record = mutator.resetEntityProp(entity, 3, "label")!
    mutator.deleteEntity(entity)
    expectRefused(record, entity)
  })

  test("refuses a record from before the stages changed", () => {
    const record = mutator.resetEntityProp(entity, 3, "label")!
    mutator.insertStage(8)
    expectRefused(record, entity)
  })
})

test("undoing a first and a last stage change of the same entity, in reverse order, restores everything", () => {
  const entity = addEntity(
    2,
    { label: "gear" },
    {
      stageDiffs: { 3: { label: "pipe" }, 5: { label: "belt" }, 7: { label: "gear" } },
      stageProperties: { excludedFromBlueprints: { 2: true, 5: true, 7: true } },
    },
  )
  const before = getStagedData(entity)
  const firstStageRecord = moveFirstStage(entity, 5)
  const lastStageRecord = moveLastStage(entity, 6)
  expectUndone(lastStageRecord, entity, ["last stage was 6", "changed from 7"])
  expectUndone(firstStageRecord, entity, ["changed from 2", "changed from 2"])
  expect(getStagedData(entity)).toBe(before)
})
