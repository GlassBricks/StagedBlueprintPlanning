// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { ButtonGuiElement, FrameGuiElement, LuaEntity } from "factorio:runtime"
import expect from "tstl-expect"
import { Prototypes } from "../../constants"
import { Events } from "../../lib"
import { Pos } from "../../lib/geometry"
import { ElementWrapper } from "../../lib/test/gui"
import { L_GuiEntityInfo } from "../../locale"
import { ProjectEntity, StageNumber } from "../../project/content/ProjectEntity"
import { luaEntityPossiblyUpdated } from "../../project/event-handlers"
import { getProjectServices } from "../../project/project-services"
import { playerCurrentStage } from "../../ui/player-current-stage"
import { applyDiffViaWorld, setupEntityIntegrationTest } from "../integration/integration-test-util"
import { pressUndo } from "../undo-util"

const ctx = setupEntityIntegrationTest()
const pos = Pos(10.5, 10.5)

let entity: ProjectEntity
before_each(() => {
  entity = ctx.buildEntity(1, { position: pos })
})
after_each(() => {
  ctx.player.opened = nil
  ctx.player.teleport([0, 0], game.surfaces[1])
})

function open(stage: StageNumber): LuaEntity {
  const worldEntity = ctx.wp.getWorldEntity(entity, stage)!
  ctx.player.teleport(worldEntity.position, worldEntity.surface)
  ctx.player.opened = worldEntity
  return worldEntity
}
function getPanel(): ElementWrapper<"frame"> | nil {
  const frame = ctx.player.gui.relative["bp100:EntityProjectInfo"] as FrameGuiElement | nil
  return frame && new ElementWrapper(frame)
}
function findButton(caption: L_GuiEntityInfo): ButtonGuiElement | nil {
  return getPanel()!.findAll("button", (button) => (button.caption as [string])[0] == caption)[0]?.element
}
function useDeconstructTool(stage: StageNumber): void {
  Events.raiseFakeEventNamed("on_player_selected_area", {
    player_index: ctx.player.index,
    item: Prototypes.StageDeconstructTool,
    entities: [ctx.wp.getWorldEntity(entity, stage)!],
    tiles: [],
    surface: ctx.surfaces[stage - 1],
    area: { left_top: pos, right_bottom: pos },
  })
}

test("is updated when a tool changes the opened entity", () => {
  open(2)
  expect(findButton(L_GuiEntityInfo.RemoveLastStage)).toBeNil()
  useDeconstructTool(5)
  expect(entity.lastStage).toBe(4)
  expect(findButton(L_GuiEntityInfo.RemoveLastStage)).toBeAny()

  new ElementWrapper(findButton(L_GuiEntityInfo.RemoveLastStage)!).click()
  expect(entity.lastStage).toBeNil()
  expect(findButton(L_GuiEntityInfo.RemoveLastStage)).toBeNil()
})

test("is updated when moving to this stage is undone", () => {
  open(3)
  new ElementWrapper(findButton(L_GuiEntityInfo.MoveToThisStage)!).click()
  expect(ctx.player.opened).toBeNil()
  after_ticks(2, () => {
    const worldEntity = ctx.wp.getWorldEntity(entity, 3)!
    expect(ctx.player.opened).toEqual(worldEntity)
    expect(entity.firstStage).toBe(3)
    expect(findButton(L_GuiEntityInfo.MoveToThisStage)!.enabled).toBe(false)

    pressUndo(ctx.player)
    expect(entity.firstStage).toBe(1)
    expect(ctx.player.opened).toEqual(worldEntity)
    expect(findButton(L_GuiEntityInfo.MoveToThisStage)!.enabled).toBe(true)
  })
})

test("does not reopen the entity if the player opened something else", () => {
  const other = ctx.buildEntity(1, { position: pos.add(2, 0) })
  open(3)
  new ElementWrapper(findButton(L_GuiEntityInfo.MoveToThisStage)!).click()
  const otherWorldEntity = ctx.wp.getWorldEntity(other, 3)!
  ctx.player.opened = otherWorldEntity
  after_ticks(2, () => {
    expect(ctx.player.opened).toEqual(otherWorldEntity)
  })
})

test("is not updated when another entity changes", () => {
  const other = ctx.buildEntity(1, { position: pos.add(2, 0) })
  open(2)
  const { element } = getPanel()!
  applyDiffViaWorld(ctx.wp, other, 2, (worldEntity) => {
    worldEntity.inserter_stack_size_override = 2
  })
  expect(element.valid).toBe(true)
})

test("is updated when merging the entity's first stage, which is not the current one", () => {
  getProjectServices(ctx.project).mutator.setEntityFirstStage(entity, 2)
  const worldEntity = open(4)
  const getStageButtons = () =>
    getPanel()!.findAll("button", ({ caption }) => caption == "Stage 1" || caption == "Stage 2")
  expect(getStageButtons().map(({ element }) => element.caption)).toEqual(["Stage 2"])

  ctx.project.mergeStage(2)
  expect(entity.firstStage).toBe(1)
  expect(ctx.player.opened).toEqual(worldEntity)
  expect(getStageButtons().map(({ element }) => element.caption)).toEqual(["Stage 1"])
  getStageButtons()[0].click()
  after_ticks(1, () => {
    expect(playerCurrentStage(ctx.player.index).get()).toBe(ctx.project.getStage(1))
  })
})

test("is gone after closing the window, also if that saves changes", () => {
  open(2).inserter_stack_size_override = 3
  ctx.player.opened = nil
  expect(entity.hasStageDiff(2)).toBe(true)
  expect(getPanel()).toBeNil()
})

test("shows a recipe and its quality as one setting", () => {
  entity = ctx.buildEntity(1, { name: "assembling-machine-2", position: pos.add(5, 0) })
  const worldEntity = ctx.wp.getWorldEntity(entity, 2)!
  worldEntity.set_recipe("iron-stick", "legendary")
  luaEntityPossiblyUpdated(worldEntity, nil)
  expect(entity.stageDiffs).toEqual({ 2: { recipe: "iron-stick", recipe_quality: "legendary" } })

  open(2)
  const getRows = (caption: string) => getPanel()!.findAll("label", (label) => label.caption == caption)
  expect(getRows("recipe")).toHaveLength(1)
  expect(getRows("recipe_quality")).toHaveLength(0)
})
