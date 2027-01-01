// Copyright (c) 2024 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { Entity } from "../../entity/Entity"
import {
  deserializeAllEntities,
  deserializeEntity,
  EntityExport,
  fromExportStageDiffs,
  serializeAllEntities,
  serializeEntity,
  StageDiffsExport,
  toExportStageDiffs,
} from "../../import-export/entity"
import { ContentMutator } from "../../project/content/ContentMutator"
import { newProjectContent } from "../../project/content/ProjectContent"
import { newProjectEntity, StageDiffs } from "../../project/content/ProjectEntity"
import { newNilPlaceholder } from "../../utils/diff-value"
import { simpleInsertPlan } from "../entity/entity-util"

test("toBpStageDiffs", () => {
  const value: StageDiffs<any> = {
    2: {
      a: 1,
      b: {},
      c: newNilPlaceholder(),
    },
  }
  const expected = {
    2: {
      a: 1,
      b: {},
      c: { __nil: true },
    },
  }
  expect(toExportStageDiffs(value)).toEqual(expected)
})
test("fromBpStageDiffs", () => {
  const value: StageDiffsExport<any> = {
    "2": {
      a: 1,
      b: {},
      c: { __nil: true },
    },
  }
  const expected: StageDiffs<any> = {
    2: {
      a: 1,
      b: {},
      c: newNilPlaceholder(),
    },
  }
  expect(fromExportStageDiffs(value)).toEqual(expected)
})

describe("serializeEntity and deserializeEntity", () => {
  it("should serialize and deserialize entity correctly", () => {
    const initialEntity = {
      name: "foo",
      a: 2,
      b: "hi",
      c: "hello",
    }
    const entity = newProjectEntity(initialEntity, { x: 1, y: 2 }, 4, 1)
    entity.setLastStage(5)
    entity.setStagedData(initialEntity, { 2: { a: 1, b: "test", c: newNilPlaceholder() } }, nil)

    const exportedEntity: EntityExport = serializeEntity(entity, 17)
    expect(exportedEntity).toEqual({
      entityNumber: 17,
      position: { x: 1, y: 2 },
      direction: 4,
      firstValue: {
        name: "foo",
        a: 2,
        b: "hi",
        c: "hello",
      },
      stageDiffs: {
        2: {
          a: 1,
          b: "test",
          c: { __nil: true },
        },
      },
      firstStage: 1,
      lastStage: 5,
      stageProperties: nil,
    })
    const imported = deserializeEntity(exportedEntity)
    expect(imported).toMatchTable({
      position: { x: 1, y: 2 },
      direction: 4,
      firstValue: {
        name: "foo",
        a: 2,
        b: "hi",
        c: "hello",
      },
      stageDiffs: {
        2: {
          a: 1,
          b: "test",
          c: newNilPlaceholder(),
        },
      },
    })
  })
  it("should handle optional direction being nil", () => {
    const entity = newProjectEntity({ name: "foo", a: 2, b: "hi", c: "hello" }, { x: 1, y: 2 }, 0, 1)
    const exported = serializeEntity(entity)
    expect(exported.direction).toBeNil()
  })
})

test("serializeAllEntities", () => {
  const content = newProjectContent()
  const mutator = new ContentMutator(content, nil)
  const entity1 = newProjectEntity({ name: "foo" }, { x: 1, y: 2 }, 4, 1)
  const entity2 = newProjectEntity({ name: "bar" }, { x: 3, y: 4 }, 6, 2)
  mutator.addEntity(entity1)
  mutator.addEntity(entity2)
  const fromId = 2
  const toId = 4
  mutator.addWireConnection({
    fromEntity: entity1,
    toEntity: entity2,
    fromId,
    toId,
  })

  const [export1, export2] = serializeAllEntities([entity1, entity2])

  expect(export1).toMatchTable({ entityNumber: 1 })
  expect(export2).toMatchTable({ entityNumber: 2 })

  expect(export1.wires).toEqual([[1, fromId, 2, toId]])
  expect(export2.wires).toEqual([[2, toId, 1, fromId]])
})

describe("deserializeAllEntities", () => {
  test("normalizes staged data without changing any stage", () => {
    const content = newProjectContent()
    const mutator = new ContentMutator(content, nil)
    deserializeAllEntities(mutator, [
      {
        entityNumber: 1,
        position: { x: 1, y: 2 },
        firstStage: 2,
        lastStage: 4,
        firstValue: { name: "foo", a: 1 } as Entity,
        stageDiffs: {
          2: { a: 2 },
          3: { a: 2, b: { __nil: true } },
          4: { a: { __nil: true } },
          5: { a: 5 },
        } as StageDiffsExport,
        stageProperties: { excludedFromBlueprints: { 1: true, 3: true } },
      },
    ])

    const [entity] = content.allEntities()
    expect([2, 3, 4].map((stage) => entity.getValueAtStage(stage))).toEqual([
      { name: "foo", a: 2 },
      { name: "foo", a: 2 },
      { name: "foo" },
    ])
    expect(entity.stageDiffs).toEqual({ 4: { a: newNilPlaceholder() } })
    expect(entity.getPropertyAllStages("excludedFromBlueprints")).toEqual({ 3: true })
  })

  test("keeps overlapping entities", () => {
    const content = newProjectContent()
    const mutator = new ContentMutator(content, nil)
    const entity: EntityExport = {
      entityNumber: 1,
      position: { x: 1, y: 2 },
      firstStage: 1,
      lastStage: nil,
      firstValue: { name: "inserter" },
    }
    deserializeAllEntities(mutator, [entity, { ...entity, entityNumber: 2, firstStage: 2 }])
    expect(content.countNumEntities()).toBe(2)
  })
})

describe("stage properties export/import", () => {
  it("should serialize and deserialize unstaged values correctly", () => {
    const entity = newProjectEntity({ name: "fast-inserter" }, { x: 1, y: 2 }, 0, 1)
    entity.setLastStage(3)

    const unstagedValue1 = { items: [simpleInsertPlan(defines.inventory.chest, "iron-ore", 0, 10)] }
    const unstagedValue2 = { items: [simpleInsertPlan(defines.inventory.chest, "copper-ore", 1, 20)] }

    entity.setUnstagedValue(1, unstagedValue1)
    entity.setUnstagedValue(3, unstagedValue2)

    const exported = serializeEntity(entity, 42)
    expect(exported.stageProperties).toEqual({
      unstagedValue: {
        1: unstagedValue1,
        3: unstagedValue2,
      },
    })

    const imported = deserializeEntity(exported)
    expect(imported.getUnstagedValue(1)).toEqual(unstagedValue1)
    expect(imported.getUnstagedValue(2)).toBeNil()
    expect(imported.getUnstagedValue(3)).toEqual(unstagedValue2)
  })

  it("should handle entity with no stage properties", () => {
    const entity = newProjectEntity({ name: "fast-inserter" }, { x: 1, y: 2 }, 0, 1)
    const exported = serializeEntity(entity)

    expect(exported.stageProperties).toBeNil()

    const imported = deserializeEntity(exported)
    expect(imported.getUnstagedValue(1)).toBeNil()
  })

  it("should handle partial unstaged values across stages", () => {
    const entity = newProjectEntity({ name: "assembling-machine-1" }, { x: 0, y: 0 }, 0, 2)
    entity.setLastStage(5)

    const unstagedValue = { items: [simpleInsertPlan(defines.inventory.crafter_input, "iron-plate", 0, 50)] }
    entity.setUnstagedValue(4, unstagedValue)

    const exported = serializeEntity(entity)
    expect(exported.stageProperties).toEqual({
      unstagedValue: {
        4: unstagedValue,
      },
    })

    const imported = deserializeEntity(exported)
    expect(imported.getUnstagedValue(2)).toBeNil()
    expect(imported.getUnstagedValue(3)).toBeNil()
    expect(imported.getUnstagedValue(4)).toEqual(unstagedValue)
    expect(imported.getUnstagedValue(5)).toBeNil()
  })

  it("should serialize and deserialize excludedFromBlueprints", () => {
    const entity = newProjectEntity({ name: "fast-inserter" }, { x: 1, y: 2 }, 0, 1)
    entity.setLastStage(5)
    entity.setExcludedFromBlueprints(2, true)
    entity.setExcludedFromBlueprints(4, true)

    const exported = serializeEntity(entity)
    expect(exported.stageProperties).toEqual({
      excludedFromBlueprints: {
        2: true,
        4: true,
      },
    })

    const imported = deserializeEntity(exported)
    expect(imported.isExcludedFromBlueprints(1)).toBe(false)
    expect(imported.isExcludedFromBlueprints(2)).toBe(true)
    expect(imported.isExcludedFromBlueprints(3)).toBe(false)
    expect(imported.isExcludedFromBlueprints(4)).toBe(true)
  })

  it("should round-trip entity with both unstagedValue and excludedFromBlueprints", () => {
    const entity = newProjectEntity({ name: "fast-inserter" }, { x: 1, y: 2 }, 0, 1)
    entity.setLastStage(5)

    const unstagedValue = { items: [simpleInsertPlan(defines.inventory.chest, "iron-ore", 0, 10)] }
    entity.setUnstagedValue(2, unstagedValue)
    entity.setExcludedFromBlueprints(3, true)

    const exported = serializeEntity(entity)
    expect(exported.stageProperties).toEqual({
      unstagedValue: { 2: unstagedValue },
      excludedFromBlueprints: { 3: true },
    })

    const imported = deserializeEntity(exported)
    expect(imported.getUnstagedValue(2)).toEqual(unstagedValue)
    expect(imported.isExcludedFromBlueprints(3)).toBe(true)
    expect(imported.isExcludedFromBlueprints(2)).toBe(false)
    expect(imported.getUnstagedValue(3)).toBeNil()
  })

  it("should deserialize legacy unstagedValue format", () => {
    const unstagedValue = { items: [simpleInsertPlan(defines.inventory.chest, "iron-ore", 0, 10)] }
    const legacyExport: EntityExport = {
      entityNumber: 1,
      firstStage: 1,
      lastStage: 3,
      firstValue: { name: "fast-inserter" },
      position: { x: 1, y: 2 },
      unstagedValue: { 2: unstagedValue },
    }

    const imported = deserializeEntity(legacyExport)
    expect(imported.getUnstagedValue(2)).toEqual(unstagedValue)
  })
})
