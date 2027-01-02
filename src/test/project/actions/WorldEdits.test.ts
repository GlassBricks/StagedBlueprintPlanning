// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LocalisedString } from "factorio:runtime"
import expect from "tstl-expect"
import { L_Game } from "../../../constants"
import { Pos } from "../../../lib/geometry"
import { L_Interaction } from "../../../locale"
import { ProjectEntity } from "../../../project/content/ProjectEntity"
import { getProjectServices } from "../../../project/project-services"
import { raiseBuilt, setupEntityIntegrationTest } from "../../integration/integration-test-util"
import { recordMessages } from "./message-test-util"

const ctx = setupEntityIntegrationTest()
const pos = Pos(10.5, 10.5)
const { north, east } = defines.direction
/** Not square, so a different direction is a different entity. */
const nonSquare = "steam-engine"

// Done by a real player, as events without a player show no messages.
describe("a refused change is reverted, and tells the player why", () => {
  function expectRefused(entities: ProjectEntity[], act: () => void, ...message: [LocalisedString, boolean][]): void {
    const shownMessages = recordMessages()
    act()
    expect(shownMessages()).toEqual(message)
    for (const entity of entities) ctx.assertEntityCorrect(entity, false)
  }

  test("rotating in a later stage", () => {
    const entity = ctx.buildEntity(2)
    const worldEntity = ctx.wp.getWorldEntity(entity, 3)!
    worldEntity.rotatable = true
    expectRefused([entity], () => assert(worldEntity.rotate({ by_player: ctx.player })), [[L_Game.CantBeRotated], true])
    expect(entity.direction).toBe(east)
  })

  test("upgrading an underground belt so that it connects to another one", () => {
    const [left, , right] = ["underground-belt", "fast-underground-belt", "underground-belt"].map((name, i) =>
      ctx.buildEntity(1, { name, type: i == 0 ? "input" : "output", position: pos.add(i, 0) }),
    )
    expectRefused(
      [left, right],
      () =>
        ctx.wp.getWorldEntity(left, 1)!.order_upgrade({
          force: "player",
          target: "fast-underground-belt",
          player: ctx.player,
        }),
      [[L_Interaction.CannotUpgradeUndergroundChangedPair], true],
    )
    expect(left.firstValue.name).toBe("underground-belt")
  })

  test("building over a preview in a different direction", () => {
    const entity = ctx.buildEntity(3, { name: nonSquare, direction: east })
    expectRefused([entity], () => ctx.buildByHand(2, nonSquare, pos, north), [
      [L_Interaction.CannotBuildDifferentDirection],
      false,
    ])
    expect(ctx.project.content.countNumEntities()).toBe(1)
    expect(ctx.surfaces[1].find_entities_filtered({ name: nonSquare })).toEqual([])
  })
})

test("a build over a preview that can't move there puts the preview back", () => {
  const earlier = ctx.buildEntity(2, { name: nonSquare, direction: north })
  getProjectServices(ctx.project).mutator.setEntityLastStage(earlier, 2)
  const later = ctx.buildEntity(4, { name: nonSquare, direction: east })

  ctx.buildByHand(1, nonSquare, pos, east)

  expect(later.firstStage).toBe(4)
  ctx.assertEntityCorrect(earlier, false)
  ctx.assertEntityCorrect(later, false)
  expect(ctx.surfaces[0].find_entities_filtered({ name: nonSquare })).toEqual([])
})

test("building over a preview tells the player from where the entity moved", () => {
  const entity = ctx.buildEntity(3)
  const shownMessages = recordMessages()
  ctx.buildByHand(2, "inserter", pos, east)
  expect(entity.firstStage).toBe(2)
  expect(shownMessages()).toEqual([[[L_Interaction.EntityMovedFromStage, ctx.project.settings.getStageName(3)], false]])
})

test("shows no messages for a change by a script", () => {
  const entity = ctx.buildEntity(3)
  const shownMessages = recordMessages()
  raiseBuilt(ctx.createEntity(2))
  expect(entity.firstStage).toBe(2)
  expect(shownMessages()).toEqual([])
})
