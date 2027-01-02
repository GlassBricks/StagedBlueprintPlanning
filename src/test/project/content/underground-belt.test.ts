// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { direction_vectors } from "util"
import { UndergroundBeltEntity } from "../../../entity/Entity"
import { Pos } from "../../../lib/geometry"
import { ContentMutator } from "../../../project/content/ContentMutator"
import { InternalProjectContent, newProjectContent } from "../../../project/content/ProjectContent"
import { newProjectEntity, StageNumber, UndergroundBeltProjectEntity } from "../../../project/content/ProjectEntity"
import { findUndergroundPair } from "../../../project/content/underground-belt"
import direction = defines.direction

let content: InternalProjectContent
let mutator: ContentMutator

before_each(() => {
  content = newProjectContent()
  mutator = new ContentMutator(content)
})
// describe.each([defines.direction.north, defines.direction.east, defines.direction.south, defines.direction.west])(
describe.each([direction.north, direction.west])("findUndergroundPair(), direction %s", (direction) => {
  function createUnderground(location: number, type: "input" | "output", stage: StageNumber) {
    const underground = newProjectEntity<UndergroundBeltEntity>(
      { name: "underground-belt", type },
      Pos.normalize(direction_vectors[direction]).times(location),
      direction,
      stage,
    )
    mutator.addEntity(underground)
    return underground
  }
  function checkPair(
    u1: UndergroundBeltProjectEntity,
    expectedPair: UndergroundBeltProjectEntity | nil,
    stage: StageNumber,
  ) {
    const pair = findUndergroundPair(content, u1, stage)
    expect(pair).toEqual(expectedPair)
    if (expectedPair) {
      const pairPair = findUndergroundPair(content, expectedPair, stage)
      expect(pairPair).toEqual(u1)
    }
  }

  test("returns nil if no pair", () => {
    const u1 = createUnderground(0, "input", 1)
    checkPair(u1, nil, 1)
  })
  test("returns nil if wrong direction", () => {
    const u1 = createUnderground(0, "input", 1)
    const u2 = createUnderground(1, "input", 1)
    checkPair(u1, nil, 1)
    checkPair(u2, nil, 1)
  })

  test("finds pair", () => {
    const u1 = createUnderground(0, "input", 1)
    const u2 = createUnderground(1, "output", 1)
    checkPair(u1, u2, 1)
  })

  test("does not find pair if not in range", () => {
    const u1 = createUnderground(0, "input", 1)
    const u2 = createUnderground(6, "output", 1)
    checkPair(u1, nil, 1)
    checkPair(u2, nil, 1)
  })

  test("if multiple pairs, returns closest", () => {
    const u1 = createUnderground(0, "input", 1)
    const u2 = createUnderground(1, "output", 1)
    const u3 = createUnderground(2, "output", 1)
    checkPair(u1, u2, 1)
    checkPair(u3, nil, 1)
  })

  test("if multiple pairs in later stages, returns first", () => {
    const u1 = createUnderground(0, "input", 1)
    const u2 = createUnderground(1, "output", 3)
    const u3 = createUnderground(2, "output", 2)
    checkPair(u1, u3, 1)
    checkPair(u1, u2, 3)
  })

  test("if beyond lastStage, does not match", () => {
    const u1 = createUnderground(0, "input", 1)
    const u2 = createUnderground(1, "output", 1)
    u2.setLastStage(1)
    checkPair(u1, u2, 1)
    checkPair(u1, nil, 2)
  })

  test("if shadowed by existing, returns nil", () => {
    const u1 = createUnderground(0, "input", 1)
    const u2 = createUnderground(1, "input", 1)
    const u3 = createUnderground(2, "output", 1)
    checkPair(u1, nil, 1)
    checkPair(u2, u3, 1)
  })

  test("if shadow is in later stage, depends on stage", () => {
    const u1 = createUnderground(0, "input", 1)
    const u2 = createUnderground(1, "input", 2)
    const u3 = createUnderground(2, "output", 1)
    checkPair(u1, u3, 1)
    checkPair(u1, nil, 2)
    checkPair(u2, u3, 2)
  })

  test("returns pair if it is in later stage", () => {
    const u1 = createUnderground(0, "input", 1)
    const u2 = createUnderground(1, "output", 2)
    checkPair(u1, u2, 1)
  })

  test("must match type", () => {
    const u1 = createUnderground(0, "input", 1)
    const u2 = createUnderground(1, "output", 1)
    u2._applyDiffAtStage(1, { name: "fast-underground-belt" })

    checkPair(u1, nil, 1)
    checkPair(u2, nil, 1)
  })

  test("if has upgrade, does not match if upgrade does not match", () => {
    const u1 = createUnderground(0, "input", 1)
    const u2 = createUnderground(1, "output", 1)
    u2.applyUpgradeAtStage(2, { name: "fast-underground-belt" })

    checkPair(u1, u2, 1)
    checkPair(u1, nil, 2)
    checkPair(u2, nil, 2)
  })

  test("findUndergroundsInLine() finds belts of any kind on the same axis within the distance", () => {
    const u1 = createUnderground(0, "input", 1)
    const u2 = createUnderground(-2, "input", 3)
    const u3 = createUnderground(2, "output", 1)
    u3.applyUpgradeAtStage(1, { name: "fast-underground-belt" })
    createUnderground(3, "output", 1)
    const crossing = newProjectEntity<UndergroundBeltEntity>(
      { name: "underground-belt", type: "input" },
      Pos.normalize(direction_vectors[direction]).times(1),
      (direction + defines.direction.east) % 16,
      1,
    )
    mutator.addEntity(crossing)
    expect(content.findUndergroundsInLine(u1, 2)).toEqual([u2, u1, u3])

    mutator.deleteEntity(u1)
    expect(content.findUndergroundsInLine(u1, 2)).toEqual([u2, u3])
  })

  test("with name argument", () => {
    const u1 = createUnderground(0, "input", 1)
    const u2 = createUnderground(1, "output", 1)
    u2.applyUpgradeAtStage(1, { name: "fast-underground-belt" })
    const pair = findUndergroundPair(content, u1, 1)
    expect(pair).toBeNil()
    const pair2 = findUndergroundPair(content, u1, 1, "fast-underground-belt")
    expect(pair2).toEqual(u2)
  })
})
