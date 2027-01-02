// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import {
  AssemblingMachineBlueprintEntity,
  InserterBlueprintEntity,
  LuaEntity,
  LuaPlayer,
  LuaSurface,
} from "factorio:runtime"
import expect, { mock } from "tstl-expect"
import { CustomInputs, L_Game, Prototypes } from "../../constants"
import { deepCopy, Events } from "../../lib"
import { Pos } from "../../lib/geometry"
import { ElementWrapper } from "../../lib/test/gui"
import { getPlayer } from "../../lib/test/misc"
import { L_GuiEntityInfo } from "../../locale"
import { ProjectEntity, StageNumber } from "../../project/content/ProjectEntity"
import { getProjectPlayerData } from "../../project/player-project-data"
import { createProject, getAllProjects } from "../../project/Project"
import { getProjectServices } from "../../project/project-services"
import { pushModItem } from "../../project/undo/mod-items"
import { createRollingStocks } from "../entity/createRollingStock"
import { clearUndoStacks, pressRedo, pressUndo } from "../undo-util"
import { applyDiffViaWorld, assertEntityCorrect, setupEntityIntegrationTest } from "./integration-test-util"

const pos = Pos(10.5, 10.5)
const pos2 = Pos(12.5, 10.5)
const pos3 = Pos(14.5, 10.5)

type ToolEvent =
  | "on_player_selected_area"
  | "on_player_alt_selected_area"
  | "on_player_reverse_selected_area"
  | "on_player_alt_reverse_selected_area"

describe("undo-redo", () => {
  const ctx = setupEntityIntegrationTest()

  function raiseToolEvent(event: ToolEvent, item: Prototypes, entities: LuaEntity[]): void {
    Events.raiseFakeEventNamed(event, {
      player_index: ctx.player.index,
      item,
      entities,
      tiles: [],
      surface: entities[0].surface,
      area: { left_top: pos, right_bottom: pos3 },
    })
  }
  function forceDelete(entities: LuaEntity[]): void {
    raiseToolEvent("on_player_selected_area", Prototypes.ForceDeleteTool, entities)
  }
  function markForDeconstruction(entity: LuaEntity): void {
    Events.raiseFakeEventNamed("on_marked_for_deconstruction", { entity, player_index: ctx.player.index })
  }
  function useFilteredMoveTool(entities: LuaEntity[]): void {
    const { surface } = entities[0]
    ctx.player.teleport(pos, surface)
    ctx.player.cursor_stack!.set_stack(Prototypes.FilteredStageMoveTool)
    for (const entity of entities) markForDeconstruction(entity)
    finishFilteredMove(ctx.player, surface)
  }
  function finishFilteredMove(player: LuaPlayer, surface: LuaSurface): void {
    Events.raiseFakeEventNamed("on_player_deconstructed_area", {
      player_index: player.index,
      surface,
      area: { left_top: pos, right_bottom: pos3 },
      item: Prototypes.FilteredStageMoveTool,
      alt: false,
    })
  }

  /** An editor setting that lets the player open previews. */
  function allowOpeningPreviews(): void {
    const settings = ctx.player.editor_settings!
    ctx.player.editor_settings = { ...settings, show_additional_entity_info_gui: true }
    after_test(() => {
      ctx.player.editor_settings = settings
    })
  }
  function openGui(entity: ProjectEntity, stage: StageNumber): ElementWrapper {
    const worldEntity = ctx.wp.getWorldOrPreviewEntity(entity, stage)!
    ctx.player.teleport(worldEntity.position, worldEntity.surface)
    ctx.player.opened = worldEntity
    after_test(() => {
      ctx.player.opened = nil
    })
    return new ElementWrapper(ctx.player.gui.relative["bp100:EntityProjectInfo"]!)
  }
  function clickButton(gui: ElementWrapper, caption: L_GuiEntityInfo): void {
    gui.find("button", (button) => (button.caption as [string])[0] == caption).click()
  }

  describe("force delete undo", () => {
    function buildWiredEntities(): [ProjectEntity, ProjectEntity] {
      const entity1 = ctx.buildEntity(3, { name: "medium-electric-pole" })
      const entity2 = ctx.buildEntity(3, { name: "medium-electric-pole", position: pos2 })
      getProjectServices(ctx.project).mutator.addWireConnection({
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

    test("does not connect a restored pole to a new one, as in Factorio", () => {
      const pole = ctx.buildEntity(1, { name: "medium-electric-pole" })
      forceDelete([ctx.wp.getWorldEntity(pole, 1)!])
      const newPole = ctx.buildEntity(1, { name: "medium-electric-pole", position: pos2 })

      pressUndo(ctx.player)
      const [restored] = ctx.project.content.allEntities().filter((entity) => entity != newPole)
      expect(restored.wireConnections?.get(newPole)).toBeNil()
      for (const entity of [restored, newPole]) ctx.assertEntityCorrect(entity, false)
    })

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

    test("restores an entity deleted in the GUI, with its stage diffs and wires", () => {
      ctx.createEntity(5, { name: "stone-wall" })
      const entity = ctx.buildEntity(3, { name: "medium-electric-pole" })
      const pole = ctx.buildEntity(3, { name: "medium-electric-pole", position: pos2 })
      getProjectServices(ctx.project).mutator.applyEntityUpgrade(entity, 4, {
        name: "medium-electric-pole",
        quality: "legendary",
      })
      getProjectServices(ctx.project).mutator.addWireConnection({
        fromEntity: entity,
        toEntity: pole,
        fromId: defines.wire_connector_id.circuit_red,
        toId: defines.wire_connector_id.circuit_red,
      })
      ctx.assertEntityCorrect(entity, 5)
      const { id } = entity

      allowOpeningPreviews()
      clickButton(openGui(entity, 5), L_GuiEntityInfo.DeleteEntity)
      ctx.assertEntityNotPresent(entity)
      expect(pole.wireConnections).toBeNil()
      expect(ctx.player.opened).toBeNil()

      pressUndo(ctx.player)
      expect(entity.id).toBe(id)
      expect(entity.stageDiffs).toEqual({ 4: { name: "medium-electric-pole", quality: "legendary" } })
      expect(entity.wireConnections?.get(pole)).toBeAny()
      ctx.assertEntityCorrect(entity, 5)
      ctx.assertEntityCorrect(pole, false)
    })

    test("does nothing if the project was deleted", () => {
      const entity = ctx.buildEntity(3)
      forceDelete([ctx.wp.getWorldEntity(entity, 3)!])
      ctx.project.delete()

      pressUndo(ctx.player)
      expect(ctx.project.content.hasEntity(entity)).toBe(false)
    })

    test("does nothing if a stage was inserted since", () => {
      const entity = ctx.buildEntity(3)
      forceDelete([ctx.wp.getWorldEntity(entity, 3)!])
      ctx.project.insertStage(2)

      pressUndo(ctx.player)
      ctx.assertEntityNotPresent(entity)
    })

    test("a group restores what it can", () => {
      const positions = [pos, pos2, pos3]
      const entities = positions.map((position) => ctx.buildEntity(3, { position }))
      forceDelete(entities.map((entity) => ctx.wp.getWorldEntity(entity, 3)!))
      const [new1, new3] = [pos, pos3].map((position) => ctx.buildEntity(3, { position }))

      pressUndo(ctx.player)
      expect(ctx.project.content.countNumEntities()).toBe(3)
      for (const entity of [new1, entities[1], new3]) ctx.assertEntityCorrect(entity, false)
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

  describe("undoing a stage move restores the entity and its stage diffs", () => {
    let entity: ProjectEntity<InserterBlueprintEntity>

    /** From stage 2, with changes in stages 3 and 5. */
    function buildStagedInserter(lastStage?: StageNumber): void {
      entity = ctx.buildEntity(2)
      setStackSize(3, 2)
      setStackSize(5, 3)
      getProjectServices(ctx.project).mutator.setEntityExcludedFromBlueprints(entity, 3, true)
      getProjectServices(ctx.project).mutator.setEntityLastStage(entity, lastStage)
    }
    function setStackSize(stage: StageNumber, value: number): void {
      applyDiffViaWorld(ctx.wp, entity, stage, (e) => {
        e.inserter_stack_size_override = value
      })
    }
    function getData() {
      const { firstStage, lastStage, firstValue, stageDiffs } = entity
      const excluded = entity.getPropertyAllStages("excludedFromBlueprints")
      return deepCopy({ firstStage, lastStage, firstValue, stageDiffs, excluded })
    }
    function useTool(event: ToolEvent, item: Prototypes, stage: StageNumber): void {
      raiseToolEvent(event, item, [ctx.wp.getWorldOrPreviewEntity(entity, stage)!])
    }
    function setSendTarget(stage: StageNumber): void {
      getProjectPlayerData(ctx.player.index, ctx.project)!.moveTargetStage = stage
    }
    function openAndClick(stage: StageNumber, buttonCaption: L_GuiEntityInfo): void {
      clickButton(openGui(entity, stage), buttonCaption)
    }

    interface StageMove {
      act: () => void
      firstStage?: StageNumber
      oldLastStage?: StageNumber
      newLastStage?: StageNumber
    }
    const moves: Record<string, StageMove> = {
      send: {
        act() {
          setSendTarget(4)
          useTool("on_player_selected_area", Prototypes.StageMoveTool, 2)
        },
        firstStage: 4,
      },
      "send, from another stage than the first": {
        act() {
          setSendTarget(5)
          useTool("on_player_alt_selected_area", Prototypes.StageMoveTool, 4)
        },
        firstStage: 5,
      },
      "filtered send": {
        act() {
          setSendTarget(4)
          useFilteredMoveTool([ctx.wp.getWorldEntity(entity, 2)!])
        },
        firstStage: 4,
      },
      "bring up": {
        act: () => useTool("on_player_reverse_selected_area", Prototypes.StageMoveTool, 4),
        firstStage: 4,
      },
      bring: {
        act: () => useTool("on_player_reverse_selected_area", Prototypes.StageMoveTool, 1),
        firstStage: 1,
      },
      "bring down": {
        act: () => useTool("on_player_alt_reverse_selected_area", Prototypes.StageMoveTool, 1),
        firstStage: 1,
      },
      "move by key": {
        act() {
          const worldEntity = ctx.wp.getWorldEntity(entity, 5)!
          ctx.player.teleport(worldEntity.position, worldEntity.surface)
          ctx.player.selected = worldEntity
          Events.raiseFakeEvent(CustomInputs.MoveToThisStage, {
            player_index: ctx.player.index,
            cursor_position: worldEntity.position,
          })
        },
        firstStage: 5,
      },
      "move in the GUI": {
        act: () => openAndClick(4, L_GuiEntityInfo.MoveToThisStage),
        firstStage: 4,
      },
      "build over a preview": {
        act: () => ctx.buildByHand(1, "inserter", pos, defines.direction.east),
        firstStage: 1,
      },
      "stage delete": {
        act: () => useTool("on_player_selected_area", Prototypes.StageDeconstructTool, 4),
        newLastStage: 3,
      },
      "stage delete at the next stage": {
        act: () => useTool("on_player_reverse_selected_area", Prototypes.StageDeconstructTool, 4),
        newLastStage: 4,
      },
      "stage delete, below an existing last stage": {
        act: () => useTool("on_player_selected_area", Prototypes.StageDeconstructTool, 3),
        oldLastStage: 5,
        newLastStage: 2,
      },
      "stage delete cancel": {
        act: () => useTool("on_player_alt_selected_area", Prototypes.StageDeconstructTool, 5),
        oldLastStage: 5,
      },
      "remove last stage in the GUI": {
        act: () => openAndClick(4, L_GuiEntityInfo.RemoveLastStage),
        oldLastStage: 5,
      },
    }

    test.each(Object.keys(moves))("%s", (name) => {
      const { act, firstStage = 2, oldLastStage, newLastStage } = moves[name]
      buildStagedInserter(oldLastStage)
      const oldData = getData()
      expect(oldData.stageDiffs).toEqual({ 3: { override_stack_size: 2 }, 5: { override_stack_size: 3 } })

      act()
      expect(entity.firstStage).toBe(firstStage)
      expect(entity.lastStage).toBe(newLastStage)

      // "Build over a preview" pushes its undo item after the event.
      after_ticks(1, () => {
        pressUndo(ctx.player)
        expect(getData()).toEqual(oldData)
        ctx.assertEntityCorrect(entity, false)
      })
    })

    test("restores the wires in the world", () => {
      const poles = [pos, pos2].map((position) => ctx.buildEntity(2, { name: "medium-electric-pole", position }))
      getProjectServices(ctx.project).mutator.addWireConnection({
        fromEntity: poles[0],
        toEntity: poles[1],
        fromId: defines.wire_connector_id.circuit_red,
        toId: defines.wire_connector_id.circuit_red,
      })
      setSendTarget(4)
      const worldPoles = poles.map((pole) => ctx.wp.getWorldEntity(pole, 2)!)
      raiseToolEvent("on_player_selected_area", Prototypes.StageMoveTool, worldPoles)
      expect(poles.map((pole) => pole.firstStage)).toEqual([4, 4])

      pressUndo(ctx.player)
      for (const pole of poles) {
        expect(pole.firstStage).toBe(2)
        ctx.assertEntityCorrect(pole, false)
      }
    })

    test("keeps an edit made since", () => {
      buildStagedInserter()
      moves["send"].act()
      setStackSize(4, 7)

      pressUndo(ctx.player)
      expect(entity.firstStage).toBe(2)
      expect(entity.firstValue.override_stack_size).toBe(7)
      expect(entity.stageDiffs).toEqual({ 5: { override_stack_size: 3 } })
      ctx.assertEntityCorrect(entity, false)
    })

    test("after building over a preview, a second undo keeps the entity", () => {
      buildStagedInserter()
      const oldData = getData()
      moves["build over a preview"].act()
      after_ticks(1, () => {
        pressUndo(ctx.player)
        ctx.player.undo_redo_stack.undo()
        after_ticks(1, () => {
          expect(getData()).toEqual(oldData)
          ctx.assertEntityCorrect(entity, false)
        })
      })
    })

    test("after undoing a mine of the moved entity", () => {
      buildStagedInserter()
      const oldData = getData()
      moves["send"].act()
      ctx.player.mine_entity(ctx.wp.getWorldEntity(entity, 4)!, true)
      ctx.assertEntityNotPresent(entity)
      after_ticks(1, () => {
        pressUndo(ctx.player)
        entity = ctx.project.content.findCompatibleEntity(
          "inserter",
          pos,
          nil,
          4,
        ) as ProjectEntity<InserterBlueprintEntity>
        expect(entity.firstStage).toBe(4)

        pressUndo(ctx.player)
        expect(getData()).toEqual(oldData)
        ctx.assertEntityCorrect(entity, false)
      })
    })

    test("does nothing if a stage was inserted since", () => {
      buildStagedInserter()
      moves["send"].act()
      ctx.project.insertStage(1)
      const data = getData()
      expect(data.firstStage).toBe(5)

      pressUndo(ctx.player)
      expect(getData()).toEqual(data)
      ctx.assertEntityCorrect(entity, false)
    })

    test("does nothing if the project was deleted", () => {
      buildStagedInserter()
      moves["send"].act()
      ctx.project.delete()

      pressUndo(ctx.player)
      expect(entity.firstStage).toBe(4)
    })

    test("a group is undone last to first", () => {
      buildStagedInserter()
      const oldData = getData()
      const { mutator } = getProjectServices(ctx.project)
      const records = [3, 5].map((stage) => mutator.setEntityFirstStage(entity, stage)[1]!)
      pushModItem(ctx.project.id, ctx.player.index, records)

      pressUndo(ctx.player)
      expect(getData()).toEqual(oldData)
      ctx.assertEntityCorrect(entity, false)
    })

    test("a refusal does not stop the rest of the group", () => {
      const entities = [pos, pos2, pos3].map((position) => ctx.buildEntity(2, { position }))
      setSendTarget(4)
      const worldEntities = entities.map((e) => ctx.wp.getWorldEntity(e, 2)!)
      raiseToolEvent("on_player_selected_area", Prototypes.StageMoveTool, worldEntities)
      getProjectServices(ctx.project).mutator.deleteEntity(entities[1])

      pressUndo(ctx.player)
      expect(entities.map((e) => e.firstStage)).toEqual([2, 4, 2])
      ctx.assertEntityCorrect(entities[0], false)
      ctx.assertEntityNotPresent(entities[1])
      ctx.assertEntityCorrect(entities[2], false)
    })

    test("moves of the filtered tool that were left over get their own undo item", () => {
      buildStagedInserter()
      const oldData = getData()
      setSendTarget(4)
      ctx.player.cursor_stack!.set_stack(Prototypes.FilteredStageMoveTool)
      markForDeconstruction(ctx.wp.getWorldEntity(entity, 2)!)

      const otherProject = createProject("other", 3)
      getProjectPlayerData(ctx.player.index, otherProject)!.moveTargetStage = 3
      const chest = otherProject.getStage(1)!.getSurface().create_entity({ name: "iron-chest", position: pos })!
      const otherEntity = otherProject.getWorldEdits().addNewEntity(chest, 1)!
      useFilteredMoveTool([chest])
      expect(otherEntity.firstStage).toBe(3)

      pressUndo(ctx.player)
      expect(otherEntity.firstStage).toBe(1)
      expect(entity.firstStage).toBe(4)

      pressUndo(ctx.player)
      expect(getData()).toEqual(oldData)
    })
  })

  describe("exclude from blueprints undo", () => {
    function useExcludeTool(event: ToolEvent, entities: ProjectEntity[], stage: StageNumber): void {
      const worldEntities = entities.map((entity) => ctx.wp.getWorldOrPreviewEntity(entity, stage)!)
      raiseToolEvent(event, Prototypes.ExcludeFromBlueprintsTool, worldEntities)
    }
    const exclude = (entities: ProjectEntity[], stage: StageNumber) =>
      useExcludeTool("on_player_selected_area", entities, stage)
    const cancelExclude = (entities: ProjectEntity[], stage: StageNumber) =>
      useExcludeTool("on_player_alt_selected_area", entities, stage)
    function clickCancel(entity: ProjectEntity, stage: StageNumber): void {
      openGui(entity, stage)
        .find("sprite-button", (button) => (button.tooltip as [string])[0] == L_Game.Cancel)
        .click()
    }

    function assertExcludedIn(entity: ProjectEntity, stages: StageNumber[]): void {
      const allStages = ctx.project.getAllStages().map((stage) => stage.stageNumber)
      expect(allStages.filter((stage) => entity.isExcludedFromBlueprints(stage))).toEqual(stages)
      const highlight = "excludedFromBlueprintsHighlight"
      expect(allStages.filter((stage) => ctx.wp.entityStorage.get(entity, highlight, stage))).toEqual(stages)
      ctx.assertEntityCorrect(entity, false)
    }
    function assertNoUndoItem(): void {
      expect(ctx.player.undo_redo_stack.get_undo_item_count()).toBe(0)
    }

    before_each(() => clearUndoStacks(ctx.player))

    test("excluding with the tool", () => {
      const entities = [ctx.buildEntity(2), ctx.buildEntity(2, { position: pos2 })]
      getProjectServices(ctx.project).mutator.setEntityExcludedFromBlueprints(entities[0], 5, true)
      getProjectServices(ctx.project).mutator.setEntityExcludedFromBlueprints(entities[1], 3, true)
      exclude(entities, 3)
      assertExcludedIn(entities[0], [3, 5])
      assertExcludedIn(entities[1], [3])

      pressUndo(ctx.player)
      assertExcludedIn(entities[0], [5])
      assertExcludedIn(entities[1], [3])
    })

    test("cancelling with the tool", () => {
      const entities = [ctx.buildEntity(2), ctx.buildEntity(2, { position: pos2 })]
      getProjectServices(ctx.project).mutator.setEntityExcludedFromBlueprints(entities[0], 3, true)
      getProjectServices(ctx.project).mutator.setEntityExcludedFromBlueprints(entities[0], 5, true)
      cancelExclude(entities, 3)
      assertExcludedIn(entities[0], [5])
      assertExcludedIn(entities[1], [])

      pressUndo(ctx.player)
      assertExcludedIn(entities[0], [3, 5])
      assertExcludedIn(entities[1], [])
    })

    test("cancelling in the GUI", () => {
      const entity = ctx.buildEntity(2)
      getProjectServices(ctx.project).mutator.setEntityExcludedFromBlueprints(entity, 3, true)
      clickCancel(entity, 3)
      assertExcludedIn(entity, [])

      pressUndo(ctx.player)
      assertExcludedIn(entity, [3])
    })

    test("adds no undo item if nothing changes", () => {
      const entity = ctx.buildEntity(2)
      cancelExclude([entity], 3)
      assertNoUndoItem()

      getProjectServices(ctx.project).mutator.setEntityExcludedFromBlueprints(entity, 3, true)
      exclude([entity], 3)
      assertNoUndoItem()
    })

    test("ignores previews in stages before the entity exists", () => {
      const inStage = ctx.buildEntity(2)
      const preview = ctx.buildEntity(4, { position: pos2 })
      exclude([preview], 3)
      assertExcludedIn(preview, [])
      assertNoUndoItem()

      exclude([inStage, preview], 3)
      assertExcludedIn(inStage, [3])
      assertExcludedIn(preview, [])

      pressUndo(ctx.player)
      assertExcludedIn(inStage, [])
      assertExcludedIn(preview, [])
      assertNoUndoItem()
    })
  })

  // Each function after a reload runs in a new Lua state, where `ctx` is not set up.
  test("a stage move with the filtered tool survives reloads", () => {
    const entity = ctx.buildEntity(2)
    getProjectServices(ctx.project).mutator.setEntityProp<InserterBlueprintEntity, "override_stack_size">(
      entity as ProjectEntity<InserterBlueprintEntity>,
      3,
      "override_stack_size",
      nil,
    )
    getProjectPlayerData(ctx.player.index, ctx.project)!.moveTargetStage = 4
    ctx.player.cursor_stack!.set_stack(Prototypes.FilteredStageMoveTool)
    markForDeconstruction(ctx.wp.getWorldEntity(entity, 2)!)
  })
    .after_reload_mods(() => {
      const player = getPlayer()
      const surface = getAllProjects()[0].getStage(2)!.getSurface()
      player.teleport(pos, surface)
      finishFilteredMove(player, surface)
    })
    .after_reload_mods(() => {
      const [project] = getAllProjects()
      const entity = project.content.findCompatibleEntity("inserter", pos, nil, 4)!
      expect(entity.firstStage).toBe(4)

      pressUndo(getPlayer())
      expect(entity.firstStage).toBe(2)
      expect((entity.getValueAtStage(3) as InserterBlueprintEntity).override_stack_size).toBeNil()
      assertEntityCorrect(project, entity, false, getProjectServices(project).worldPresentation)
    })

  test("an undo item that waits for the end of the event survives a reload", () => {
    ctx.buildEntity(2)
    ctx.buildByHand(1, "inserter", pos, defines.direction.east)
  }).after_reload_mods(() => {
    const [project] = getAllProjects()
    const entity = project.content.findCompatibleEntity("inserter", pos, nil, 1)!
    expect(entity.firstStage).toBe(1)

    pressUndo(getPlayer())
    expect(entity.firstStage).toBe(2)
    assertEntityCorrect(project, entity, false, getProjectServices(project).worldPresentation)
  })

  test("a change reaches the world after a reload, when the project services are made again", () => {
    ctx.buildEntity(1)
  }).after_reload_mods(() => {
    const [project] = getAllProjects()
    const entity = project.content.findCompatibleEntity("inserter", pos, nil, 1)!
    getProjectServices(project).mutator.setEntityDirection(entity, defines.direction.south)
    for (const stage of project.getAllStages()) {
      const worldEntity = stage.getSurface().find_entity("inserter", pos)
      expect(worldEntity?.direction).toBe(defines.direction.south)
    }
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
    })

    test("updates the world once", () => {
      const entities = [pos, pos2, pos3].map((position) => ctx.buildEntity(3, { position }))
      forceDelete(entities.map((entity) => ctx.wp.getWorldEntity(entity, 3)!))

      const onFlush = mock.on(ctx.wp, "onFlush")
      pressUndo(ctx.player)
      expect(onFlush).toHaveBeenCalledTimes(1)
      for (const entity of entities) ctx.assertEntityCorrect(entity, false)
    })

    test("restores a pair of underground belts deleted together", () => {
      const left = ctx.buildEntity(2, { name: "underground-belt", type: "input" })
      const right = ctx.buildEntity(3, { name: "underground-belt", type: "output", position: pos2 })
      forceDelete([ctx.wp.getWorldEntity(left, 3)!, ctx.wp.getWorldEntity(right, 3)!])
      ctx.assertEntityNotPresent(left)
      ctx.assertEntityNotPresent(right)

      pressUndo(ctx.player)
      ctx.assertEntityCorrect(left, false)
      ctx.assertEntityCorrect(right, false)
      expect(ctx.wp.getWorldEntity(left, 2)!.underground_belt_neighbour).toBeNil()
      expect(ctx.wp.getWorldEntity(left, 3)!.underground_belt_neighbour).toEqual(ctx.wp.getWorldEntity(right, 3))
    })

    test("restores the carriages of a train deleted together", () => {
      const carriages = createRollingStocks(ctx.surfaces[2], "locomotive", "cargo-wagon")
      const entities = carriages.map((carriage) => ctx.project.getWorldEdits().addNewEntity(carriage, 3)!)
      const orientations = carriages.map((carriage) => carriage.orientation)
      forceDelete(carriages)
      for (const entity of entities) ctx.assertEntityNotPresent(entity)

      pressUndo(ctx.player)
      for (const entity of entities) ctx.assertEntityCorrect(entity, false)
      const restored = entities.map((entity) => ctx.wp.getWorldEntity(entity, 3)!)
      expect(restored.map((carriage) => carriage.orientation)).toEqual(orientations)
      expect(restored[0].train!.carriages).toHaveLength(2)
    })
  })

  describe("building over an entity, then undo, redo, undo", () => {
    const { east, south } = defines.direction

    function assertEachStep(entities: ProjectEntity[], assertOld: () => void, assertNew: () => void): void {
      const stageDiffs = entities.map((entity) => entity.stageDiffs)
      function assertKept(): void {
        expect(ctx.project.content.countNumEntities()).toBe(entities.length)
        entities.forEach((entity, i) => {
          expect(entity.stageDiffs).toBeAny().and.toEqual(stageDiffs[i])
          ctx.assertEntityCorrect(entity, false)
        })
      }
      assertNew()
      assertKept()
      for (const [press, assertStep] of [
        [pressUndo, assertOld],
        [pressRedo, assertNew],
        [pressUndo, assertOld],
      ] as const) {
        press(ctx.player)
        assertStep()
        assertKept()
      }
    }

    test("upgrade", () => {
      const entity = ctx.buildEntity(2)
      applyDiffViaWorld(ctx.wp, entity, 4, (e) => {
        e.inserter_stack_size_override = 2
      })
      ctx.buildByHand(2, "fast-inserter", pos, east)
      assertEachStep(
        [entity],
        () => expect(entity.firstValue.name).toBe("inserter"),
        () => expect(entity.firstValue.name).toBe("fast-inserter"),
      )
    })

    test("rotated belt", () => {
      const entity = ctx.buildEntity(2, { name: "transport-belt" })
      getProjectServices(ctx.project).mutator.applyEntityUpgrade(entity, 4, { name: "fast-transport-belt" })
      ctx.buildByHand(2, "transport-belt", pos, south)
      assertEachStep(
        [entity],
        () => expect(entity.direction).toBe(east),
        () => expect(entity.direction).toBe(south),
      )
    })

    test("upgraded underground pair", () => {
      const pair = [
        ctx.buildEntity(2, { name: "underground-belt", type: "input" }),
        ctx.buildEntity(2, { name: "underground-belt", type: "output", position: pos2 }),
      ]
      for (const entity of pair) {
        getProjectServices(ctx.project).mutator.applyEntityUpgrade(entity, 4, { name: "express-underground-belt" })
      }
      const names = () => pair.map((entity) => entity.firstValue.name)
      ctx.buildByHand(2, "fast-underground-belt", pos, east)
      assertEachStep(
        pair,
        () => expect(names()).toEqual(["underground-belt", "underground-belt"]),
        () => expect(names()).toEqual(["fast-underground-belt", "fast-underground-belt"]),
      )
    })
  })

  describe("build and mine by hand", () => {
    test("undoing a build deletes the entity, and redo adds it again", () => {
      ctx.buildByHand(2, "iron-chest", pos)
      expect(ctx.project.content.countNumEntities()).toBe(1)
      pressUndo(ctx.player)
      expect(ctx.project.content.countNumEntities()).toBe(0)
      pressRedo(ctx.player)
      expect(ctx.project.content.countNumEntities()).toBe(1)
    })

    test("undoing the build of a car deletes it by the next tick", () => {
      ctx.buildByHand(2, "car", pos)
      expect(ctx.project.content.countNumEntities()).toBe(1)
      pressUndo(ctx.player)
      after_ticks(1, () => expect(ctx.project.content.countNumEntities()).toBe(0))
    })

    test("redoing a mine deletes the entity", () => {
      const entity = ctx.buildEntity(2)
      ctx.player.mine_entity(ctx.wp.getWorldEntity(entity, 2)!, true)
      pressUndo(ctx.player)
      expect(ctx.project.content.countNumEntities()).toBe(1)
      pressRedo(ctx.player)
      expect(ctx.project.content.countNumEntities()).toBe(0)
    })
  })

  describe("reviving the ghost of a mined entity, outside the editor", () => {
    type Assembler = ProjectEntity<AssemblingMachineBlueprintEntity>
    let entity: Assembler
    before_each(() => {
      ctx.player.set_controller({ type: defines.controllers.god })
      entity = ctx.buildEntity(1, { name: "assembling-machine-2", direction: 0 })
      applyDiffViaWorld(ctx.wp, entity, 2, (worldEntity) => worldEntity.set_recipe("copper-cable"))
    })
    after_each(() => ctx.player.set_controller({ type: defines.controllers.editor }))

    function getGhost(): LuaEntity {
      return ctx.surfaces[0].find_entities_filtered({ type: "entity-ghost" })[0]
    }
    function changeGhostAndRevive(change: (ghost: LuaEntity) => void, check: (restored: Assembler) => void): void {
      clearUndoStacks(ctx.player)
      ctx.player.teleport([10, 14], ctx.surfaces[0])
      ctx.player.mine_entity(ctx.wp.getWorldEntity(entity, 1)!, true)
      expect(ctx.project.content.countNumEntities()).toBe(0)
      after_ticks(1, () => {
        pressUndo(ctx.player)
        change(getGhost())
        getGhost().revive({ raise_revive: true })

        const [restored] = ctx.project.content.allEntities() as Assembler[]
        expect(restored.id).toBe(entity.id)
        ctx.assertEntityCorrect(restored, false)
        expect(restored.getValueAtStage(2)!.recipe).toBe("copper-cable")
        check(restored)
      })
    }

    test("keeps settings changed on the ghost", () => {
      changeGhostAndRevive(
        (ghost) => ghost.set_recipe("iron-gear-wheel"),
        (restored) => expect(restored.firstValue.recipe).toBe("iron-gear-wheel"),
      )
    })

    test("keeps an upgrade of the ghost", () => {
      changeGhostAndRevive(
        (ghost) => ghost.order_upgrade({ force: "player", target: "assembling-machine-3", player: ctx.player }),
        (restored) => expect(restored.firstValue.name).toBe("assembling-machine-3"),
      )
    })

    test("changes nothing if the ghost was not changed", () => {
      const items = [
        {
          id: { name: "speed-module" },
          items: { in_inventory: [{ inventory: defines.inventory.crafter_modules, stack: 0 }] },
        },
      ]
      getProjectServices(ctx.project).mutator.setEntityProp(entity, 1, "items", items)
      changeGhostAndRevive(
        (ghost) => expect(ghost.insert_plan.length).toBe(1),
        (restored) => {
          expect(restored.firstValue).toEqual(entity.firstValue)
          expect(restored.stageDiffs).toEqual(entity.stageDiffs)
          expect(restored.getUnstagedValue(1)).toBeNil()
        },
      )
    })
  })

  describe("changes that Factorio undoes without an event", () => {
    const red = defines.wire_connector_id.circuit_red
    const poles = { name: "medium-electric-pole" }

    function dragWire(from: ProjectEntity, to: ProjectEntity, stage: StageNumber): void {
      const { player } = ctx
      player.teleport(pos2, ctx.surfaces[stage - 1])
      player.cursor_stack!.set_stack("red-wire")
      for (const entity of [from, to]) {
        player.selected = ctx.wp.getWorldEntity(entity, stage)
        expect(player.drag_wire({ position: entity.position })).toBe(true)
        Events.raiseFakeEventNamed(CustomInputs.Build as never, { player_index: player.index } as never)
      }
      player.cursor_stack!.clear()
      player.selected = nil
    }
    function hasRedWire(from: ProjectEntity, to: ProjectEntity): boolean {
      const connections = from.wireConnections?.get(to)
      if (!connections) return false
      for (const connection of connections) {
        if (connection.fromId == red) return true
      }
      return false
    }

    test.each([1, 2])("a wire, added and then removed in stage %s", (stage) => {
      const from = ctx.buildEntity(1, { ...poles })
      const to = ctx.buildEntity(1, { ...poles, position: pos3 })
      const assertWired = (isWired: boolean) => {
        expect(hasRedWire(from, to)).toBe(isWired)
        ctx.assertEntityCorrect(from, false)
        ctx.assertEntityCorrect(to, false)
      }
      clearUndoStacks(ctx.player)
      dragWire(from, to, stage)
      assertWired(true)
      dragWire(from, to, stage)
      assertWired(false)
      for (const [press, isWired] of [
        [pressUndo, true],
        [pressUndo, false],
        [pressRedo, true],
        [pressRedo, false],
      ] as const) {
        press(ctx.player)
        assertWired(isWired)
      }
    })

    const gears = "iron-gear-wheel"
    function assertRecipe(entity: ProjectEntity, stage: StageNumber, recipe: string | nil): void {
      expect((entity.getValueAtStage(stage) as { recipe?: string }).recipe).toBe(recipe)
      if (stage > 1) expect(entity.hasStageDiff(stage)).toBe(recipe != nil)
      ctx.assertEntityCorrect(entity, false)
    }
    function assertUndoAndRedo(entity: ProjectEntity, stage: StageNumber): void {
      assertRecipe(entity, stage, gears)
      pressUndo(ctx.player)
      assertRecipe(entity, stage, nil)
      pressRedo(ctx.player)
      assertRecipe(entity, stage, gears)
    }

    test.each([1, 2])("copied settings, in stage %s", (stage) => {
      const target = ctx.buildEntity(1, { name: "assembling-machine-2" })
      const source = ctx.buildEntity(1, { name: "assembling-machine-2", position: pos.plus(Pos(4, 0)) })
      applyDiffViaWorld(ctx.wp, source, stage, (e) => e.set_recipe(gears))
      clearUndoStacks(ctx.player)
      ctx.player.teleport(pos, ctx.surfaces[stage - 1])
      ctx.wp.getWorldEntity(target, stage)!.copy_settings(ctx.wp.getWorldEntity(source, stage)!, ctx.player)
      assertUndoAndRedo(target, stage)
    })

    test.each([1, 2])("a blueprint pasted over an entity, in stage %s", (stage) => {
      const target = ctx.buildEntity(1, { name: "assembling-machine-2" })
      clearUndoStacks(ctx.player)
      ctx.player.teleport([0, 0], ctx.surfaces[stage - 1])
      const stack = ctx.player.cursor_stack!
      stack.set_stack("blueprint")
      const bpEntity: AssemblingMachineBlueprintEntity = {
        entity_number: 1,
        name: "assembling-machine-2",
        position: Pos(0.5, 0.5),
        recipe: gears,
      }
      stack.set_blueprint_entities([bpEntity])
      stack.blueprint_snap_to_grid = [1, 1]
      stack.blueprint_absolute_snapping = true
      ctx.player.build_from_cursor({ position: pos, build_mode: defines.build_mode.forced })
      stack.clear()
      assertUndoAndRedo(target, stage)
    })
  })

  describe("destroyed by another mod's script", () => {
    let entity: ProjectEntity
    before_each(() => {
      entity = ctx.buildEntity(2)
      applyDiffViaWorld(ctx.wp, entity, 4, (e) => {
        e.inserter_stack_size_override = 2
      })
    })

    test("is deleted by the next tick if nothing is built", () => {
      const other = ctx.buildEntity(2, { position: pos2 })
      ctx.wp.getWorldEntity(other, 2)!.destroy({ raise_destroy: true })
      after_ticks(1, () => {
        ctx.assertEntityNotPresent(other)
        ctx.assertEntityCorrect(entity, false)
      })
    })

    test("is updated if an upgrade is built in the same tick", () => {
      ctx.wp.getWorldEntity(entity, 2)!.destroy({ raise_destroy: true })
      ctx.surfaces[1].create_entity({
        name: "fast-inserter",
        position: pos,
        direction: defines.direction.east,
        force: "player",
        raise_built: true,
      })
      after_ticks(1, () => {
        expect(ctx.project.content.countNumEntities()).toBe(1)
        expect(entity.firstValue.name).toBe("fast-inserter")
        expect(entity.stageDiffs).toEqual({ 4: { override_stack_size: 2 } })
        ctx.assertEntityCorrect(entity, false)
      })
    })
  })
})
