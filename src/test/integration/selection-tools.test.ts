// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity } from "factorio:runtime"
import expect, { mock } from "tstl-expect"
import { Prototypes } from "../../constants"
import { Events } from "../../lib"
import { BBox, Pos } from "../../lib/geometry"
import { getProjectPlayerData } from "../../project/player-project-data"
import { getProjectServices } from "../../project/project-services"
import { pressUndo } from "../undo-util"
import { setupEntityIntegrationTest } from "./integration-test-util"

const pos = Pos(10.5, 10.5)
const pos2 = Pos(12.5, 10.5)

describe("selection-tools", () => {
  const ctx = setupEntityIntegrationTest()

  type SelectionEvent =
    | "on_player_selected_area"
    | "on_player_alt_selected_area"
    | "on_player_reverse_selected_area"
    | "on_player_alt_reverse_selected_area"

  function select(event: SelectionEvent, item: string, stage: number, entities: LuaEntity[]): void {
    getProjectPlayerData(ctx.player.index, ctx.project)!.moveTargetStage = 4
    Events.raiseFakeEventNamed(event, {
      player_index: ctx.player.index,
      item,
      entities,
      tiles: [],
      surface: ctx.surfaces[stage - 1],
      area: BBox.around(pos, 10),
    })
  }

  describe("a selection updates the world once", () => {
    test.each<[SelectionEvent, string]>([
      ["on_player_alt_selected_area", Prototypes.StageMoveTool],
      ["on_player_reverse_selected_area", Prototypes.StageMoveTool],
      ["on_player_selected_area", Prototypes.StageDeconstructTool],
      ["on_player_reverse_selected_area", Prototypes.StageDeconstructTool],
      ["on_player_selected_area", Prototypes.ExcludeFromBlueprintsTool],
      ["on_player_selected_area", Prototypes.ForceDeleteTool],
      ["on_player_selected_area", Prototypes.StagedCutTool],
    ])("%s with %s", (event, item) => {
      const entities = [ctx.buildEntity(2, { position: pos }), ctx.buildEntity(2, { position: pos2 })]
      const onFlush = mock.on(ctx.wp, "onFlush")

      select(
        event,
        item,
        3,
        entities.map((e) => ctx.wp.getWorldEntity(e, 3)!),
      )

      expect(onFlush).toHaveBeenCalledTimes(1)
      for (const entity of entities) {
        if (ctx.project.content.hasEntity(entity)) ctx.assertEntityCorrect(entity, false)
        else ctx.assertEntityNotPresent(entity)
      }
    })

    test("cleanup tool", () => {
      const blockers = [pos, pos2].map((position) => ctx.createEntity(4, { name: "stone-wall", position }))
      const entities = [ctx.buildEntity(3, { position: pos }), ctx.buildEntity(3, { position: pos2 })]
      for (const blocker of blockers) blocker.destroy()
      const onFlush = mock.on(ctx.wp, "onFlush")

      select(
        "on_player_selected_area",
        Prototypes.CleanupTool,
        4,
        entities.map((e) => ctx.wp.getWorldOrPreviewEntity(e, 4)!),
      )

      expect(onFlush).toHaveBeenCalledTimes(1)
      for (const entity of entities) ctx.assertEntityCorrect(entity, false)
    })

    test("filtered stage move tool, for each entity", () => {
      const entity = ctx.buildEntity(2, { name: "car" })
      getProjectPlayerData(ctx.player.index, ctx.project)!.moveTargetStage = 4
      ctx.player.cursor_stack!.set_stack(Prototypes.FilteredStageMoveTool)
      const onFlush = mock.on(ctx.wp, "onFlush")

      Events.raiseFakeEventNamed("on_marked_for_deconstruction", {
        entity: ctx.wp.getWorldEntity(entity, 2)!,
        player_index: ctx.player.index,
      })

      expect(entity.firstStage).toBe(4)
      expect(onFlush).toHaveBeenCalledTimes(1)
    })
  })

  describe("cleanup tool", () => {
    test("fixes error entity", () => {
      const blocker = ctx.createEntity(4, { name: "stone-wall" })
      const entity = ctx.buildEntity(3)
      ctx.assertEntityCorrect(entity, 4)

      blocker.destroy()
      Events.raiseFakeEventNamed("on_player_selected_area", {
        player_index: ctx.player.index,
        item: Prototypes.CleanupTool,
        entities: [ctx.wp.getWorldOrPreviewEntity(entity, 4)!],
        tiles: [],
        surface: ctx.surfaces[3],
        area: { left_top: pos, right_bottom: pos },
      })
      ctx.assertEntityCorrect(entity, false)
    })
  })

  describe("force delete tool", () => {
    test("deletes multiple entities with group undo", () => {
      const entity1 = ctx.buildEntity(3, { position: pos })
      const entity2 = ctx.buildEntity(3, { position: pos2 })

      Events.raiseFakeEventNamed("on_player_selected_area", {
        player_index: ctx.player.index,
        item: Prototypes.ForceDeleteTool,
        entities: [ctx.wp.getWorldEntity(entity1, 3)!, ctx.wp.getWorldEntity(entity2, 3)!],
        tiles: [],
        surface: ctx.surfaces[2],
        area: { left_top: pos, right_bottom: pos2 },
      })
      ctx.assertEntityNotPresent(entity1)
      ctx.assertEntityNotPresent(entity2)

      pressUndo(ctx.player)
      ctx.assertEntityCorrect(entity1, false)
      ctx.assertEntityCorrect(entity2, false)
    })

    test.each(["earlier", "later"])("deletes only the %s of two entities at the same position", (selected) => {
      const earlier = ctx.buildEntity(1, { name: "iron-chest" })
      getProjectServices(ctx.project).mutator.setEntityLastStage(earlier, 2)
      const later = ctx.buildEntity(4, { name: "steel-chest" })
      const [deleted, kept] = selected == "earlier" ? [earlier, later] : [later, earlier]

      select("on_player_selected_area", Prototypes.ForceDeleteTool, 2, [ctx.wp.getWorldOrPreviewEntity(deleted, 2)!])

      expect(ctx.project.content.hasEntity(deleted)).toBe(false)
      ctx.assertEntityCorrect(kept, false)
    })

    test.each([false, true])("deletes entities of different stages at the same position, reversed: %s", (reversed) => {
      const earlier = ctx.buildEntity(1, { name: "iron-chest" })
      getProjectServices(ctx.project).mutator.setEntityLastStage(earlier, 2)
      const later = ctx.buildEntity(4, { name: "steel-chest" })
      const selected = [ctx.wp.getWorldEntity(earlier, 2)!, ctx.wp.getWorldOrPreviewEntity(later, 2)!]
      if (reversed) selected.reverse()

      select("on_player_selected_area", Prototypes.ForceDeleteTool, 2, selected)

      ctx.assertEntityNotPresent(earlier)
      ctx.assertEntityNotPresent(later)
    })
  })

  describe("stage move tool", () => {
    test("sends entity to target stage", () => {
      const entity = ctx.buildEntity(2)
      getProjectPlayerData(ctx.player.index, ctx.project)!.moveTargetStage = 4

      Events.raiseFakeEventNamed("on_player_selected_area", {
        player_index: ctx.player.index,
        item: Prototypes.StageMoveTool,
        entities: [ctx.wp.getWorldEntity(entity, 2)!],
        tiles: [],
        surface: ctx.surfaces[1],
        area: { left_top: pos, right_bottom: pos },
      })
      expect(entity.firstStage).toBe(4)
      ctx.assertEntityCorrect(entity, false)
    })

    test("normal select only sends if entity first stage matches current stage", () => {
      const entity = ctx.buildEntity(2)
      getProjectPlayerData(ctx.player.index, ctx.project)!.moveTargetStage = 4

      Events.raiseFakeEventNamed("on_player_selected_area", {
        player_index: ctx.player.index,
        item: Prototypes.StageMoveTool,
        entities: [ctx.wp.getWorldEntity(entity, 3)!],
        tiles: [],
        surface: ctx.surfaces[2],
        area: { left_top: pos, right_bottom: pos },
      })
      expect(entity.firstStage).toBe(2)
    })

    test("alt select sends regardless of first stage", () => {
      const entity = ctx.buildEntity(2)
      getProjectPlayerData(ctx.player.index, ctx.project)!.moveTargetStage = 4

      Events.raiseFakeEventNamed("on_player_alt_selected_area", {
        player_index: ctx.player.index,
        item: Prototypes.StageMoveTool,
        entities: [ctx.wp.getWorldEntity(entity, 3)!],
        tiles: [],
        surface: ctx.surfaces[2],
        area: { left_top: pos, right_bottom: pos },
      })
      expect(entity.firstStage).toBe(4)
      ctx.assertEntityCorrect(entity, false)
    })

    test("brings entity to stage via reverse select", () => {
      const entity = ctx.buildEntity(4)

      Events.raiseFakeEventNamed("on_player_reverse_selected_area", {
        player_index: ctx.player.index,
        item: Prototypes.StageMoveTool,
        entities: [ctx.wp.getWorldOrPreviewEntity(entity, 2)!],
        tiles: [],
        surface: ctx.surfaces[1],
        area: { left_top: pos, right_bottom: pos },
      })
      expect(entity.firstStage).toBe(2)
      ctx.assertEntityCorrect(entity, false)
    })

    test("brings entity down to stage via alt-reverse select", () => {
      const entity = ctx.buildEntity(4)

      Events.raiseFakeEventNamed("on_player_alt_reverse_selected_area", {
        player_index: ctx.player.index,
        item: Prototypes.StageMoveTool,
        entities: [ctx.wp.getWorldOrPreviewEntity(entity, 2)!],
        tiles: [],
        surface: ctx.surfaces[1],
        area: { left_top: pos, right_bottom: pos },
      })
      expect(entity.firstStage).toBe(2)
      ctx.assertEntityCorrect(entity, false)
    })
  })

  describe("stage deconstruct tool", () => {
    test("reverse select sets last stage", () => {
      const entity = ctx.buildEntity(1)

      Events.raiseFakeEventNamed("on_player_reverse_selected_area", {
        player_index: ctx.player.index,
        item: Prototypes.StageDeconstructTool,
        entities: [ctx.wp.getWorldEntity(entity, 3)!],
        tiles: [],
        surface: ctx.surfaces[2],
        area: { left_top: pos, right_bottom: pos },
      })
      expect(entity.lastStage).toBe(3)
      ctx.assertEntityCorrect(entity, false)
    })
  })
})
