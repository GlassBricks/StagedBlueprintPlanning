// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity } from "factorio:runtime"
import expect from "tstl-expect"
import { Prototypes } from "../../constants"
import { ProjectEntity } from "../../entity/ProjectEntity"
import { Events } from "../../lib"
import { Pos } from "../../lib/geometry"
import * as _notifications from "../../project/actions/notifications"
import { getProjectPlayerData } from "../../project/player-project-data"
import { moduleMock } from "../module-mock"
import { pressUndo } from "../undo-util"
import { applyDiffViaWorld, setupEntityIntegrationTest } from "./integration-test-util"

const pos = Pos(10.5, 10.5)
const pos2 = Pos(12.5, 10.5)
const pos3 = Pos(14.5, 10.5)

describe("undo-redo", () => {
  const ctx = setupEntityIntegrationTest()
  const notifications = moduleMock(_notifications, false)

  function forceDelete(entities: LuaEntity[]): void {
    Events.raiseFakeEventNamed("on_player_selected_area", {
      player_index: ctx.player.index,
      item: Prototypes.ForceDeleteTool,
      entities,
      tiles: [],
      surface: entities[0].surface,
      area: { left_top: pos, right_bottom: pos3 },
    })
  }

  describe("force delete undo", () => {
    function buildWiredEntities(): [ProjectEntity, ProjectEntity] {
      const entity1 = ctx.buildEntity(3, { name: "medium-electric-pole" })
      const entity2 = ctx.buildEntity(3, { name: "medium-electric-pole", position: pos2 })
      ctx.project.content.addWireConnection({
        fromEntity: entity1,
        toEntity: entity2,
        fromId: defines.wire_connector_id.circuit_red,
        toId: defines.wire_connector_id.circuit_red,
      })
      return [entity1, entity2]
    }
    function assertWired(entity1: ProjectEntity, entity2: ProjectEntity): void {
      expect(entity1.wireConnections?.get(entity2)).toBeAny()
      for (const stage of $range(3, 6)) {
        const connector = ctx.wp
          .getWorldEntity(entity1, stage)!
          .get_wire_connector(defines.wire_connector_id.circuit_red, true)
        expect(connector.connections.map((c) => c.target.owner)).toEqual([ctx.wp.getWorldEntity(entity2, stage)])
      }
      ctx.assertEntityCorrect(entity1, false)
      ctx.assertEntityCorrect(entity2, false)
    }

    test("restores wires between entities deleted together", () => {
      const [entity1, entity2] = buildWiredEntities()
      assertWired(entity1, entity2)

      forceDelete([ctx.wp.getWorldEntity(entity1, 3)!, ctx.wp.getWorldEntity(entity2, 3)!])
      ctx.assertEntityNotPresent(entity1)
      ctx.assertEntityNotPresent(entity2)

      pressUndo(ctx.player)
      assertWired(entity1, entity2)
    })

    test("restores wires to an entity that was not deleted", () => {
      const [entity1, entity2] = buildWiredEntities()
      forceDelete([ctx.wp.getWorldEntity(entity1, 3)!])

      pressUndo(ctx.player)
      assertWired(entity1, entity2)
    })

    test("does nothing if the project was deleted", () => {
      const entity = ctx.buildEntity(3)
      forceDelete([ctx.wp.getWorldEntity(entity, 3)!])
      ctx.project.delete()

      pressUndo(ctx.player)
      expect(ctx.project.content.hasEntity(entity)).toBe(false)
      expect(notifications.notifyUndoRefused).not.toHaveBeenCalled()
    })

    test("shows a message if a stage was inserted since", () => {
      const entity = ctx.buildEntity(3)
      forceDelete([ctx.wp.getWorldEntity(entity, 3)!])
      ctx.project.insertStage(2)

      pressUndo(ctx.player)
      ctx.assertEntityNotPresent(entity)
      expect(notifications.notifyUndoRefused).toHaveBeenCalledTimes(1)
    })

    test("a group restores what it can, and shows one message for all that was refused", () => {
      const positions = [pos, pos2, pos3]
      const entities = positions.map((position) => ctx.buildEntity(3, { position }))
      forceDelete(entities.map((entity) => ctx.wp.getWorldEntity(entity, 3)!))
      const [new1, new3] = [pos, pos3].map((position) => ctx.buildEntity(3, { position }))

      pressUndo(ctx.player)
      expect(ctx.project.content.countNumEntities()).toBe(3)
      for (const entity of [new1, entities[1], new3]) ctx.assertEntityCorrect(entity, false)
      expect(notifications.notifyUndoRefused).toHaveBeenCalledTimes(1)
    })

    test("restores entity after force delete", () => {
      const entity = ctx.buildEntity(3)
      applyDiffViaWorld(ctx.wp, entity, 4, (e) => {
        e.inserter_stack_size_override = 2
      })

      Events.raiseFakeEventNamed("on_player_selected_area", {
        player_index: ctx.player.index,
        item: Prototypes.ForceDeleteTool,
        entities: [ctx.wp.getWorldEntity(entity, 4)!],
        tiles: [],
        surface: ctx.surfaces[3],
        area: { left_top: pos, right_bottom: pos },
      })
      ctx.assertEntityNotPresent(entity)

      pressUndo(ctx.player)
      ctx.assertEntityCorrect(entity, false)
    })
  })

  describe("move entity to stage undo", () => {
    test("restores entity to original stage after bring-to-stage", () => {
      const entity = ctx.buildEntity(3)

      Events.raiseFakeEventNamed("on_player_reverse_selected_area", {
        player_index: ctx.player.index,
        item: Prototypes.StageMoveTool,
        entities: [ctx.wp.getWorldOrPreviewEntity(entity, 2)!],
        tiles: [],
        surface: ctx.surfaces[1],
        area: { left_top: pos, right_bottom: pos },
      })
      expect(entity.firstStage).toBe(2)

      pressUndo(ctx.player)
      expect(entity.firstStage).toBe(3)
      ctx.assertEntityCorrect(entity, false)
    })
  })

  describe("send to stage undo", () => {
    test("restores entity to original stage after send", () => {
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

      pressUndo(ctx.player)
      expect(entity.firstStage).toBe(2)
      ctx.assertEntityCorrect(entity, false)
    })
  })

  describe("bring to stage undo", () => {
    test("restores entity to original stage after bring", () => {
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

      pressUndo(ctx.player)
      expect(entity.firstStage).toBe(4)
      ctx.assertEntityCorrect(entity, false)
    })
  })

  describe("bring down to stage undo", () => {
    test("restores entity to original stage after bring down", () => {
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

      pressUndo(ctx.player)
      expect(entity.firstStage).toBe(4)
      ctx.assertEntityCorrect(entity, false)
    })
  })

  describe("last stage set undo", () => {
    test("removes last stage after undo", () => {
      const entity = ctx.buildEntity(1)

      Events.raiseFakeEventNamed("on_player_selected_area", {
        player_index: ctx.player.index,
        item: Prototypes.StageDeconstructTool,
        entities: [ctx.wp.getWorldEntity(entity, 3)!],
        tiles: [],
        surface: ctx.surfaces[2],
        area: { left_top: pos, right_bottom: pos },
      })
      expect(entity.lastStage).toBe(2)

      pressUndo(ctx.player)
      expect(entity.lastStage).toBe(nil)
      ctx.assertEntityCorrect(entity, false)
    })
  })

  describe("last stage cancel undo", () => {
    test("restores last stage after cancel undo", () => {
      const entity = ctx.buildEntity(1)

      Events.raiseFakeEventNamed("on_player_selected_area", {
        player_index: ctx.player.index,
        item: Prototypes.StageDeconstructTool,
        entities: [ctx.wp.getWorldEntity(entity, 4)!],
        tiles: [],
        surface: ctx.surfaces[3],
        area: { left_top: pos, right_bottom: pos },
      })
      expect(entity.lastStage).toBe(3)

      Events.raiseFakeEventNamed("on_player_alt_selected_area", {
        player_index: ctx.player.index,
        item: Prototypes.StageDeconstructTool,
        entities: [ctx.wp.getWorldEntity(entity, 3)!],
        tiles: [],
        surface: ctx.surfaces[2],
        area: { left_top: pos, right_bottom: pos },
      })
      expect(entity.lastStage).toBe(nil)

      pressUndo(ctx.player)
      expect(entity.lastStage).toBe(3)
      ctx.assertEntityCorrect(entity, false)
    })
  })

  describe("group undo", () => {
    test("restores all entities from single force delete selection", () => {
      const entity1 = ctx.buildEntity(3)
      const entity2 = ctx.buildEntity(3, { position: pos2 })
      const entity3 = ctx.buildEntity(3, { position: pos3 })

      Events.raiseFakeEventNamed("on_player_selected_area", {
        player_index: ctx.player.index,
        item: Prototypes.ForceDeleteTool,
        entities: [
          ctx.wp.getWorldEntity(entity1, 3)!,
          ctx.wp.getWorldEntity(entity2, 3)!,
          ctx.wp.getWorldEntity(entity3, 3)!,
        ],
        tiles: [],
        surface: ctx.surfaces[2],
        area: { left_top: pos, right_bottom: pos3 },
      })
      ctx.assertEntityNotPresent(entity1)
      ctx.assertEntityNotPresent(entity2)
      ctx.assertEntityNotPresent(entity3)

      pressUndo(ctx.player)
      ctx.assertEntityCorrect(entity1, false)
      ctx.assertEntityCorrect(entity2, false)
      ctx.assertEntityCorrect(entity3, false)
      expect(notifications.notifyUndoRefused).not.toHaveBeenCalled()
    })
  })
})
