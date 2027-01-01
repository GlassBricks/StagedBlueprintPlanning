// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { AssemblingMachineEntity } from "../../../entity/Entity"
import { ContentMutator } from "../../../project/content/ContentMutator"
import { newProjectContent } from "../../../project/content/ProjectContent"
import {
  InternalProjectEntity,
  newProjectEntity,
  StageDiffsInternal,
  StageNumber,
} from "../../../project/content/ProjectEntity"
import { normalizeStagedData } from "../../../project/content/staged-data-normalize"
import { isNilPlaceholder, newNilPlaceholder } from "../../../utils/diff-value"

interface TestEntity extends AssemblingMachineEntity {
  a?: unknown
  b?: unknown
}

const stages = [1, 2, 3, 4, 5, 6]

/** Sets the stage diffs without normalizing them. */
function makeEntity(
  firstStage: StageNumber,
  lastStage: StageNumber | nil,
  firstValue: Partial<TestEntity>,
  stageDiffs: StageDiffsInternal<TestEntity>,
): InternalProjectEntity<TestEntity> {
  const entity = newProjectEntity<TestEntity>({ name: "foo", ...firstValue }, { x: 0, y: 0 }, 0, firstStage)
  entity.setLastStage(lastStage)
  entity.stageDiffs = stageDiffs
  return entity
}

/** As strings, which tell an empty table from nil. */
function getResolvedValues(entity: InternalProjectEntity<TestEntity>): string[] {
  return stages.map((stage) => serpent.line(entity.getValueAtStage(stage)))
}

function normalizeAndCheckValues(entity: InternalProjectEntity<TestEntity>): boolean {
  const valuesBefore = getResolvedValues(entity)
  const changed = normalizeStagedData(entity)
  expect(getResolvedValues(entity)).toEqual(valuesBefore)
  return changed
}

test("train couplings are removed", () => {
  const entity = makeEntity(1, nil, { a: 1 }, {})
  const firstValue = entity.firstValue as { stock_connections?: unknown }
  firstValue.stock_connections = { stock: 2 }
  expect(normalizeStagedData(entity)).toBe(true)
  expect(firstValue).toEqual({ name: "foo", a: 1 })
  expect(normalizeStagedData(entity)).toBe(false)
})

describe("recipe and its quality", () => {
  const noRecipe = { recipe: newNilPlaceholder(), recipe_quality: newNilPlaceholder() }

  test("a first value with only a recipe gets normal quality", () => {
    const entity = makeEntity(1, nil, {}, {})
    entity.firstValue.recipe = "a"
    expect(normalizeStagedData(entity)).toBe(true)
    expect(entity.firstValue).toEqual({ name: "foo", recipe: "a", recipe_quality: "normal" })
    expect(normalizeStagedData(entity)).toBe(false)
  })

  test("a diff with only a recipe gets the quality below, or else normal", () => {
    const entity = makeEntity(1, nil, { recipe: "a", recipe_quality: "legendary" }, { 2: { recipe: "b" } })
    expect(normalizeAndCheckValues(entity)).toBe(true)
    expect(entity.stageDiffs).toEqual({ 2: { recipe: "b", recipe_quality: "legendary" } })
    expect(normalizeStagedData(entity)).toBe(false)

    const withoutBelow = makeEntity(1, nil, {}, { 2: { recipe: "b" } })
    expect(normalizeStagedData(withoutBelow)).toBe(true)
    expect(withoutBelow.stageDiffs).toEqual({ 2: { recipe: "b", recipe_quality: "normal" } })
    expect(normalizeStagedData(withoutBelow)).toBe(false)
  })

  test("a diff with only a quality gets the recipe below", () => {
    const firstValue = { recipe: "a", recipe_quality: "normal" }
    const entity = makeEntity(1, nil, firstValue, { 2: { recipe_quality: "legendary" } })
    expect(normalizeAndCheckValues(entity)).toBe(true)
    expect(entity.stageDiffs).toEqual({ 2: { recipe: "a", recipe_quality: "legendary" } })
  })

  test("a quality without a recipe is removed", () => {
    const entity = makeEntity(1, nil, {}, { 2: { recipe_quality: "legendary" } })
    expect(normalizeStagedData(entity)).toBe(true)
    expect(entity.stageDiffs).toBeNil()
  })

  test("a diff is removed only if both are the same as below", () => {
    const entity = makeEntity(
      1,
      nil,
      { recipe: "a", recipe_quality: "normal" },
      { 2: { recipe: "a", recipe_quality: "normal" }, 3: { recipe: "b", recipe_quality: "normal" }, 4: noRecipe },
    )
    expect(normalizeAndCheckValues(entity)).toBe(true)
    expect(entity.stageDiffs).toEqual({ 3: { recipe: "b", recipe_quality: "normal" }, 4: noRecipe })
    expect(normalizeStagedData(entity)).toBe(false)
  })
})

test("redundant properties after a redundant pair are also removed", () => {
  const props = { quality: "rare", recipe: "a", recipe_quality: "normal", a: 1, b: 2 }
  const entity = makeEntity(1, nil, props, { 2: { name: "foo", ...props }, 3: { name: "foo", ...props, b: 3 } })
  expect(normalizeAndCheckValues(entity)).toBe(true)
  expect(entity.stageDiffs).toEqual({ 3: { b: 3 } })
  expect(normalizeStagedData(entity)).toBe(false)
})

describe("stage diffs", () => {
  test("normalized staged data is not changed", () => {
    const entity = makeEntity(2, 5, { a: 1 }, { 3: { a: 2 }, 5: { a: newNilPlaceholder(), b: 1 } })
    expect(normalizeAndCheckValues(entity)).toBe(false)
    expect(entity.firstValue).toEqual({ name: "foo", a: 1 })
    expect(entity.stageDiffs).toEqual({ 3: { a: 2 }, 5: { a: newNilPlaceholder(), b: 1 } })
  })

  test("diffs at or below the first stage are folded into the first value", () => {
    const entity = makeEntity(3, nil, { a: 1, b: 1 }, { 2: { a: 2 }, 3: { a: 3, b: newNilPlaceholder() }, 4: { a: 4 } })
    expect(normalizeAndCheckValues(entity)).toBe(true)
    expect(entity.firstValue).toEqual({ name: "foo", a: 3 })
    expect(entity.stageDiffs).toEqual({ 4: { a: 4 } })
  })

  test("diffs above the last stage are removed", () => {
    const entity = makeEntity(1, 3, { a: 1 }, { 3: { a: 2 }, 4: { a: 3 }, 5: { b: 1 } })
    expect(normalizeAndCheckValues(entity)).toBe(true)
    expect(entity.stageDiffs).toEqual({ 3: { a: 2 } })
  })

  test("properties equal to the value below are removed, and so are diffs without any left", () => {
    const entity = makeEntity(1, nil, { a: { x: 1 } }, { 2: { a: { x: 1 }, b: 1 }, 3: { b: 1 }, 4: { b: 2 } })
    expect(normalizeAndCheckValues(entity)).toBe(true)
    expect(entity.stageDiffs).toEqual({ 2: { b: 1 }, 4: { b: 2 } })
  })

  test("setting a property to nil is removed only if there is no value below", () => {
    const entity = makeEntity(1, nil, { a: 1 }, { 2: { a: newNilPlaceholder(), b: newNilPlaceholder() } })
    expect(normalizeAndCheckValues(entity)).toBe(true)
    expect(entity.stageDiffs).toEqual({ 2: { a: newNilPlaceholder() } })
  })

  test("a diff that only becomes redundant after folding another is removed", () => {
    const entity = makeEntity(2, nil, { a: 1 }, { 2: { a: 2 }, 3: { a: 2 } })
    expect(normalizeAndCheckValues(entity)).toBe(true)
    expect(entity.firstValue.a).toBe(2)
    expect(entity.stageDiffs).toBeNil()
  })

  test("a diff that only equals the first value after removing another is removed", () => {
    const entity = makeEntity(1, nil, { a: 1 }, { 2: { a: 1 }, 3: { a: 1 }, 4: { a: 2 }, 5: { a: 1 } })
    expect(normalizeAndCheckValues(entity)).toBe(true)
    expect(entity.stageDiffs).toEqual({ 4: { a: 2 }, 5: { a: 1 } })
  })

  test("a real empty table is not the nil placeholder", () => {
    const emptyToNil = makeEntity(1, nil, { a: {} }, { 2: { a: newNilPlaceholder() } })
    expect(normalizeAndCheckValues(emptyToNil)).toBe(false)
    expect(emptyToNil.stageDiffs![2]!.a).toEqual(newNilPlaceholder())

    const nilToEmpty = makeEntity(1, nil, {}, { 2: { a: {} } })
    expect(normalizeAndCheckValues(nilToEmpty)).toBe(false)
    expect(nilToEmpty.stageDiffs![2]!.a).not.toEqual(newNilPlaceholder())

    const emptyToEmpty = makeEntity(1, nil, { a: {} }, { 2: { a: {} } })
    expect(normalizeAndCheckValues(emptyToEmpty)).toBe(true)
    expect(emptyToEmpty.stageDiffs).toBeNil()
  })

  test("empty diffs are removed", () => {
    const entity = makeEntity(1, nil, { a: 1 }, { 2: {} })
    expect(normalizeAndCheckValues(entity)).toBe(true)
    expect(entity.stageDiffs).toBeNil()
  })

  test("every combination of diffs keeps its values, and is normalized after one pass", () => {
    const getOption = (index: number): unknown => (index == 0 ? nil : [1, {}, newNilPlaceholder()][index - 1])
    const numOptions = 4
    const pick = (combination: number, position: number) =>
      getOption(math.floor(combination / numOptions ** position) % numOptions)

    for (const combination of $range(0, numOptions ** 6 - 1)) {
      const stageDiffs: Record<StageNumber, { a?: unknown }> = {}
      for (const stage of $range(1, 5)) stageDiffs[stage] = { a: pick(combination, stage) }
      const a = pick(combination, 0)
      const entity = makeEntity(2, 4, { a: isNilPlaceholder(a) ? nil : a }, stageDiffs)

      const valuesBefore = getResolvedValues(entity).join()
      normalizeStagedData(entity)
      const valuesAfter = getResolvedValues(entity).join()
      if (valuesAfter != valuesBefore) error(`combination ${combination}: ${valuesBefore} became ${valuesAfter}`)
      if (normalizeStagedData(entity)) error(`combination ${combination}: not normalized after one pass`)
      for (const [stage] of pairs(entity.stageDiffs ?? {})) {
        const [below, value] = [stage - 1, stage].map((s) => serpent.line(entity.getValueAtStage(s)))
        if (below == value) error(`combination ${combination}: redundant diff at stage ${stage}`)
      }
    }
  })
})

test("stage properties outside the entity's stages are removed", () => {
  const entity = makeEntity(2, 4, {}, {})
  const items = { items: [] }
  entity.stageProperties = {
    unstagedValue: { 1: items, 5: items },
    excludedFromBlueprints: { 1: true, 2: true, 4: true, 5: true },
  }
  expect(normalizeStagedData(entity)).toBe(true)
  expect(entity.getPropertyAllStages("unstagedValue")).toBeNil()
  expect(entity.getPropertyAllStages("excludedFromBlueprints")).toEqual({ 2: true, 4: true })
  expect(normalizeStagedData(entity)).toBe(false)
})

test("an empty table of stage properties is removed", () => {
  const entity = makeEntity(1, nil, {}, {})
  delete entity.stageDiffs
  entity.stageProperties = { excludedFromBlueprints: {} }
  expect(normalizeStagedData(entity)).toBe(true)
  expect(entity.getPropertyAllStages("excludedFromBlueprints")).toBeNil()
  expect(normalizeStagedData(entity)).toBe(false)
})

test("a vehicle only keeps staged data in its one stage", () => {
  const entity = newProjectEntity<TestEntity>({ name: "locomotive" }, { x: 0, y: 0 }, 0, 2)
  entity.stageDiffs = { 3: { a: 1 } }
  entity.stageProperties = { excludedFromBlueprints: { 1: true, 2: true, 3: true } }
  expect(normalizeStagedData(entity)).toBe(true)
  expect(entity.stageDiffs).toBeNil()
  expect(entity.getPropertyAllStages("excludedFromBlueprints")).toEqual({ 2: true })
})

test("addEntity normalizes the entity", () => {
  const content = newProjectContent()
  const mutator = new ContentMutator(content, nil)
  const entity = makeEntity(1, nil, { a: 1 }, { 2: { a: 1 }, 3: { a: 2 } })
  mutator.addEntity(entity)
  expect(entity.stageDiffs).toEqual({ 3: { a: 2 } })
})
