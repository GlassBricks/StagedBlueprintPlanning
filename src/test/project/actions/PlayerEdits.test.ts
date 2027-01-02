// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { PlayerIndex } from "factorio:runtime"
import expect from "tstl-expect"
import { InserterEntity, MovableEntity } from "../../../entity/Entity"
import { Pos, Position } from "../../../lib/geometry"
import { L_Interaction } from "../../../locale"
import { PlayerEdits } from "../../../project/actions"
import { ProjectEntity } from "../../../project/content/ProjectEntity"
import { getProjectServices } from "../../../project/project-services"
import { ProjectMutator } from "../../../project/world/ProjectMutator"
import { createRollingStocks } from "../../entity/createRollingStock"
import { countWorldUpdates, raiseBuilt, setupEntityIntegrationTest } from "../../integration/integration-test-util"
import { clearUndoStacks } from "../../undo-util"
import { recordMessages, ShownMessage } from "./message-test-util"

const ctx = setupEntityIntegrationTest()
const pos = Pos(10.5, 10.5)
const pos2 = Pos(12.5, 10.5)

let edits: PlayerEdits
let mutator: ProjectMutator
let player: PlayerIndex
/** In stage 3. */
let entities: ProjectEntity[]
before_each(() => {
  edits = ctx.project.getPlayerEdits()
  mutator = getProjectServices(ctx.project).mutator
  player = ctx.player.index
  entities = [ctx.buildEntity(3, { position: pos }), ctx.buildEntity(3, { position: pos2 })]
  ctx.player.teleport([0, 0], ctx.surfaces[0])
  clearUndoStacks(ctx.player)
})

function countUndoItems(): number {
  return ctx.player.undo_redo_stack.get_undo_item_count()
}

function expectOneGesture(edit: () => boolean, ...messages: ShownMessage[]): void {
  const shownMessages = recordMessages()
  const numUpdates = countWorldUpdates(() => expect(edit()).toBe(true))
  expect(numUpdates).comment("world updates").toBe(1)
  expect(countUndoItems()).comment("undo items").toBe(1)
  expect(shownMessages()).toEqual(messages)
  for (const entity of entities) {
    if (ctx.project.content.hasEntity(entity)) ctx.assertEntityCorrect(entity, false)
    else ctx.assertEntityNotPresent(entity)
  }
}

function expectNothingChanged(edit: () => boolean, ...messages: ShownMessage[]): void {
  const shownMessages = recordMessages()
  const numUpdates = countWorldUpdates(() => expect(edit()).toBe(false))
  expect(numUpdates).comment("world updates").toBe(0)
  expect(countUndoItems()).comment("undo items").toBe(0)
  expect(shownMessages()).toEqual(messages)
}

function expectFirstStages(...stages: number[]): void {
  expect(entities.map((entity) => entity.firstStage)).toEqual(stages)
}

function expectLastStages(lastStage1: number | nil, lastStage2: number | nil): void {
  expect(entities[0].lastStage).toBe(lastStage1)
  expect(entities[1].lastStage).toBe(lastStage2)
}

const pastLastStage: ShownMessage = [[L_Interaction.CannotMovePastLastStage], true]
const intersects: ShownMessage = [[L_Interaction.MoveWillIntersectAnotherEntity], true]

describe("moveToStage()", () => {
  test.each([2, 4])("to stage %d: tells from where", (stage) => {
    const message: ShownMessage = [[L_Interaction.EntityMovedFromStage, ctx.project.settings.getStageName(3)], false]
    expectOneGesture(() => edits.moveToStage(entities, stage, player), message, message)
    expectFirstStages(stage, stage)
  })

  test("already at the stage", () => {
    const message: ShownMessage = [[L_Interaction.AlreadyAtFirstStage], true]
    expectNothingChanged(() => edits.moveToStage(entities, 3, player), message, message)
  })

  test("refused", () => {
    mutator.setEntityLastStage(entities[0], 4)
    expectNothingChanged(() => edits.moveToStage([entities[0]], 5, player), pastLastStage)
    expectFirstStages(3, 3)
  })
})

describe("bringToStage()", () => {
  test("down", () => {
    expectOneGesture(() => edits.bringToStage(entities, 2, player))
    expectFirstStages(2, 2)
  })

  test("up: shows >>", () => {
    expectOneGesture(() => edits.bringToStage(entities, 4, player), [">>", false], [">>", false])
    expectFirstStages(4, 4)
  })

  test("already at the stage", () => {
    expectNothingChanged(() => edits.bringToStage(entities, 3, player))
  })

  test("one of them refused", () => {
    mutator.setEntityLastStage(entities[0], 4)
    expectOneGesture(() => edits.bringToStage(entities, 5, player), pastLastStage, [">>", false])
    expectFirstStages(3, 5)
  })

  test("refused, as another entity is in the way", () => {
    mutator.setEntityLastStage(entities[0], 3)
    const later = ctx.buildEntity(5, { position: pos })
    expectNothingChanged(() => edits.bringToStage([later], 2, player), intersects)
    expect(later.firstStage).toBe(5)
  })
})

describe("sendToStage()", () => {
  test("up", () => {
    expectOneGesture(() => edits.sendToStage(entities, 3, 4, player))
    expectFirstStages(4, 4)
  })

  test("down: shows <<", () => {
    expectOneGesture(() => edits.sendToStage(entities, 3, 2, player), ["<<", false], ["<<", false])
    expectFirstStages(2, 2)
  })

  test("already at the stage", () => {
    expectNothingChanged(() => edits.sendToStage(entities, 4, 3, player))
  })

  test("refused", () => {
    mutator.setEntityLastStage(entities[0], 4)
    expectNothingChanged(() => edits.sendToStage([entities[0]], 3, 5, player), pastLastStage)
    expectFirstStages(3, 3)
  })
})

test("sendToStageInGesture() returns the record, and leaves the undo item to the caller", () => {
  const shownMessages = recordMessages()
  const numUpdates = countWorldUpdates(() => {
    expect(edits.sendToStageInGesture(entities[0], 3, 2, player)).toMatchTable({ kind: "first-stage", newStage: 2 })
  })
  expect(numUpdates).toBe(1)
  expect(countUndoItems()).toBe(0)
  expect(shownMessages()).toEqual([["<<", false]])
  expectFirstStages(2, 3)
})

describe("setLastStage()", () => {
  test("to a stage", () => {
    expectOneGesture(() => edits.setLastStage(entities, 4, player))
    expectLastStages(4, 4)
  })

  test("to none", () => {
    for (const entity of entities) mutator.setEntityLastStage(entity, 4)
    expectOneGesture(() => edits.setLastStage(entities, nil, player))
    expectLastStages(nil, nil)
  })

  test("already the last stage", () => {
    expectNothingChanged(() => edits.setLastStage(entities, nil, player))
  })

  test("refused, as it is before the first stage", () => {
    expectNothingChanged(
      () => edits.setLastStage([entities[0]], 2, player),
      [[L_Interaction.CannotDeleteBeforeFirstStage], true],
    )
    expectLastStages(nil, nil)
  })

  test("refused, as another entity is in the way", () => {
    mutator.setEntityLastStage(entities[0], 3)
    ctx.buildEntity(5, { position: pos })
    expectNothingChanged(() => edits.setLastStage([entities[0]], nil, player), intersects)
    expectLastStages(3, nil)
  })
})

describe("setExcludedFromBlueprints()", () => {
  const areExcluded = () => entities.map((entity) => entity.isExcludedFromBlueprints(4))

  test.each([
    { label: "excludes the entities", excluded: true },
    { label: "includes the entities again", excluded: false },
  ])("$label", ({ excluded }) => {
    for (const entity of entities) mutator.setEntityExcludedFromBlueprints(entity, 4, !excluded)
    expectOneGesture(() => edits.setExcludedFromBlueprints(entities, 4, excluded, player))
    expect(areExcluded()).toEqual([excluded, excluded])
  })

  test("already so", () => {
    expectNothingChanged(() => edits.setExcludedFromBlueprints(entities, 4, false, player))
    expect(areExcluded()).toEqual([false, false])
  })
})

describe("forceDelete()", () => {
  test("deletes the entities", () => {
    expectOneGesture(() => edits.forceDelete(entities, player))
    expect(entities.some((entity) => ctx.project.content.hasEntity(entity))).toBe(false)
  })

  test("no entities", () => {
    expectNothingChanged(() => edits.forceDelete([], player))
  })
})

describe("repair()", () => {
  function buildBlocked(position: Position): ProjectEntity {
    const blocker = ctx.createEntity(4, { name: "stone-wall", position })
    const entity = ctx.buildEntity(3, { position })
    ctx.assertEntityCorrect(entity, 4)
    blocker.destroy()
    return entity
  }

  test("repairs entities with an error, and leaves the others alone", () => {
    const broken = [buildBlocked(Pos(10.5, 14.5)), buildBlocked(Pos(12.5, 14.5))]
    const correctInWorld = ctx.wp.getWorldEntity(entities[0], 4)!
    correctInWorld.inserter_stack_size_override = 3

    const numUpdates = countWorldUpdates(() => expect(edits.repair([...broken, entities[0]], 4)).toBe(true))

    expect(numUpdates).toBe(1)
    for (const entity of broken) ctx.assertEntityCorrect(entity, false)
    expect(correctInWorld.inserter_stack_size_override).toBe(3)
  })

  test("returns false if no entity has an error", () => {
    expect(countWorldUpdates(() => expect(edits.repair(entities, 4)).toBe(false))).toBe(0)
  })
})

describe.each(["resetProp", "movePropDown"] as const)("%s()", (method) => {
  test.each(["override_stack_size", true] as const)("of %s is one gesture", (prop) => {
    const entity = entities[0] as ProjectEntity<InserterEntity>
    mutator.setEntityProp(entity, 4, "override_stack_size", 2)
    expectOneGesture(() => edits[method](entity, 4, prop, player))
    expect(entity.hasStageDiff()).toBe(false)
  })

  test.each(["name", true] as const)("of %s does nothing without a diff", (prop) => {
    expectNothingChanged(() => edits[method](entities[0], 4, prop, player))
  })
})

test.each(["resetVehicleLocation", "setVehicleLocationHere"] as const)(
  "%s() updates the world once for a whole train",
  (method) => {
    const carriages = createRollingStocks(ctx.surfaces[2], "locomotive", "cargo-wagon", "cargo-wagon")
    const train = carriages.map((carriage) => raiseBuilt<MovableEntity>(carriage))
    for (const entity of train) mutator.changeEntityPosition(entity, Pos.plus(entity.position, Pos(1, 0)))
    expect(countWorldUpdates(() => edits[method](train[0]))).toBe(1)
    for (const entity of train) ctx.assertEntityCorrect(entity, false)
  },
)
