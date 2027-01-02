// Copyright (c) 2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BlueprintEntity, LuaEntity, LuaGuiElement, LuaPlayer, MapPositionArray } from "factorio:runtime"
import expect from "tstl-expect"
import {
  exportBlueprintBookToFile,
  exportBlueprintBookToString,
  onPlayerSetupBlueprint,
  submitProjectBlueprintBookTask,
  takeStageBlueprint,
} from "../../blueprints/blueprint-creation"
import { createStageReference, getReferencedStage } from "../../blueprints/stage-reference"
import { StagedBlueprintSetupEvent } from "../../declarations/bp100-events"
import { Pos } from "../../lib/geometry"
import { cancelCurrentTask, getCurrentTask, isTaskRunning, runEntireCurrentTask } from "../../lib/task"
import { ElementWrapper } from "../../lib/test/gui"
import { luaEntityPossiblyUpdated } from "../../project/event-handlers"
import { _deleteAllProjects, createProject, Project, Stage } from "../../project/Project"
import { getProjectServices } from "../../project/project-services"
import { simpleInsertPlan } from "../entity/entity-util"

let project: Project
let player: LuaPlayer
before_each(() => {
  project = createProject("test", 4)
  player = game.players[1]
})

after_each(() => {
  _deleteAllProjects()
  game.players[1].cursor_stack?.clear()
})

function createEntity(stage: Stage, pos: MapPositionArray = [0.5, 0.5], name: string = "iron-chest"): LuaEntity {
  return assert(
    stage.getSurface().create_entity({
      name,
      position: pos,
      force: "player",
      raise_built: true,
    }),
  )
}

describe("on_player_setup_blueprint custom event", () => {
  // Errors in handlers are caught by protectedAction, so assert outside of handlers.
  function onSetupBlueprint(handler: (event: StagedBlueprintSetupEvent) => void): void {
    script.on_event(onPlayerSetupBlueprint, handler)
    after_test(() => script.on_event(onPlayerSetupBlueprint, nil))
  }

  test("entity_mapping matches blueprint entities after filtering", () => {
    const stage = project.getStage(1)!
    const names = ["iron-chest", "steel-chest", "iron-chest", "transport-belt"]
    // placed in reverse, so creation order differs from blueprint order
    for (const i of $range(names.length - 1, 0, -1)) {
      createEntity(stage, [i + 0.5, 0.5], names[i])
    }
    stage.getSettings().blueprintOverrideSettings.blacklist.set(newLuaSet("iron-chest"))

    const raised: { entities: BlueprintEntity[]; mapping: Readonly<Record<number, LuaEntity>> }[] = []
    onSetupBlueprint(({ stack, entity_mapping }) => {
      raised.push({ entities: stack.get_blueprint_entities()!, mapping: entity_mapping })
    })

    expect(takeStageBlueprint(stage, player)).toBe(true)
    expect(raised).toHaveLength(1)
    const { entities, mapping } = raised[0]
    expect(entities).toHaveLength(2)
    expect(table_size(mapping)).toBe(2)
    const offset = Pos.minus(entities[0].position, mapping[1].position)
    for (const entity of entities) {
      const source = mapping[entity.entity_number]
      expect(source.name).toBe(entity.name)
      expect(Pos.minus(entity.position, source.position)).toEqual(offset)
    }
  })

  test("is raised with the finished blueprint, and changes are kept", () => {
    const stage = project.getStage(1)!
    createEntity(stage)
    const kept = createEntity(stage, [1.5, 0.5], "steel-chest")
    stage.getSettings().blueprintOverrideSettings.blacklist.set(newLuaSet("iron-chest"))
    stage.getSettings().stageBlueprintSettings.description.set("Stage notes")

    const events: StagedBlueprintSetupEvent[] = []
    const labels: (string | nil)[] = []
    const descriptions: string[] = []
    onSetupBlueprint((event) => {
      const { stack } = event
      events.push(event)
      labels.push(stack.label)
      descriptions.push(stack.blueprint_description)
      stack.label = "Processed"
    })

    expect(takeStageBlueprint(stage, player)).toBe(true)
    expect(events).toHaveLength(1)
    const event = events[0]
    expect(event.player_index).toBe(player.index)
    expect(event.surface).toEqual(stage.getSurface())
    expect(event.area).toEqual(stage.getBlueprintBBox())
    expect(event.entity_mapping).toEqual({ 1: kept })
    expect(labels).toEqual([project.settings.getStageName(1)])
    expect(descriptions).toEqual(["Stage notes"])

    expect(player.cursor_stack!.label).toBe("Processed")
  })

  test("is raised once for repeated stage references, without changing the template", () => {
    const stage = project.getStage(1)!
    createEntity(stage)
    const template = project.settings.blueprintBookTemplate
      .getOrCreate(project, project.settings.projectName.get())
      .get_inventory(defines.inventory.item_main)!
    createStageReference(template[1], stage)

    const stageSurfaceIndex = stage.getSurface().index
    let calls = 0
    onSetupBlueprint(({ stack, surface }) => {
      if (surface.index == stageSurfaceIndex) stack.label = `Processed ${++calls}`
    })
    submitProjectBlueprintBookTask(project, player)
    runEntireCurrentTask()

    const pages = player.cursor_stack!.get_inventory(defines.inventory.item_main)!
    expect(calls).toBe(1)
    expect(pages[0].label).toBe("Processed 1")
    expect(pages[1].label).toBe("Processed 1")
    expect(getReferencedStage(template[1])).toBe(stage)
  })
})

test("can take single blueprint using stage settings", () => {
  project.settings.defaultBlueprintSettings.snapToGrid.set(Pos(2, 3))
  project.settings.defaultBlueprintSettings.positionRelativeToGrid.set(Pos(4, 5))
  project.settings.defaultBlueprintSettings.appendStageNumbersToIcons.set(true)
  const stage = project.getStage(1)!
  stage.getSettings().stageBlueprintSettings.description.set("Test")

  const stack = player.cursor_stack!
  const ret = takeStageBlueprint(stage, player)

  expect(ret).toBe(false)

  createEntity(stage)

  const ret2 = takeStageBlueprint(stage, player)
  expect(ret2).toBe(true)

  expect(stack.blueprint_snap_to_grid).toEqual(Pos(2, 3))
  expect(stack.blueprint_position_relative_to_grid).toEqual(Pos(4, 5))
  expect(stack.label).toEqual(project.settings.getStageName(1))
  expect(stack.blueprint_description).toEqual("Test")

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0].name).toBe("iron-chest")

  expect(stack.preview_icons).toMatchTable([{ index: 1, signal: { type: "virtual", name: "signal-1" } }])
})

describe("customBlueprintName()", () => {
  test("Respects customBlueprintName settings", () => {
    const stage = project.getStage(1)!
    createEntity(stage)

    const stack = player.cursor_stack!
    takeStageBlueprint(stage, player)
    expect(stack.label).toEqual(project.settings.getStageName(1))

    stage.getSettings().blueprintOverrideSettings.customBlueprintName.set("")
    takeStageBlueprint(stage, player)
    // Factorio treats empty string label as nil
    expect(stack.label).toBeNil()

    stage.getSettings().blueprintOverrideSettings.customBlueprintName.set("My Custom Name")
    takeStageBlueprint(stage, player)
    expect(stack.label).toEqual("My Custom Name")
  })
})

test("includes only entities present in last x stages or in additionalWhitelist when stageLimit set", () => {
  const [stage1, stage2, stage3, stage4] = project.getAllStages()

  createEntity(stage1) // not included
  const e1 = createEntity(stage1, [1.5, 1.5]) // included, as has changed in stage 2
  const e1Proj = project.content.findCompatibleWithLuaEntity(e1, nil, 1)!
  const e1Stage2 = project.getWorldEntities().getWorldEntity(e1Proj, 2)!
  e1Stage2.get_inventory(defines.inventory.chest)!.set_bar(3)
  luaEntityPossiblyUpdated(e1Stage2, nil)
  const e2 = createEntity(stage2, [2.5, 2.5]) // included
  const e3 = createEntity(stage3, [3.5, 3.5]) // included
  createEntity(stage4, [4.5, 4.5]) // not included

  const e4 = createEntity(stage1, [5.5, 5.5], "steel-chest") // included, in additional whitelist

  const e5 = createEntity(stage1, [6.5, 6.5], "iron-chest") // included, has wire-connection with e3
  getProjectServices(project).mutator.addWireConnection({
    fromEntity: project.content.findCompatibleWithLuaEntity(e5, nil, 1)!,
    toEntity: project.content.findCompatibleWithLuaEntity(e3, nil, 3)!,
    fromId: defines.wire_connector_id.circuit_red,
    toId: defines.wire_connector_id.circuit_red,
  })

  const pole1 = createEntity(stage3, [7.5, 7.5], "small-electric-pole") // included, is in stage 3
  const pole2 = createEntity(stage1, [8.5, 8.5], "small-electric-pole") // included, has connection with pole1
  const pole1Project = project.content.findCompatibleWithLuaEntity(pole1, nil, 1)!
  const pole2Project = project.content.findCompatibleWithLuaEntity(pole2, nil, 1)!
  getProjectServices(project).mutator.addWireConnection({
    fromEntity: pole1Project,
    toEntity: pole2Project,
    fromId: defines.wire_connector_id.pole_copper,
    toId: defines.wire_connector_id.pole_copper,
  })

  createEntity(stage1, [20.5, 20.5], "small-electric-pole") // not included, no connections

  const includedEntities = [e1, e2, e3, e4, e5, pole1, pole2]

  const stack = player.cursor_stack!
  const overrideSettings = stage3.getSettings().blueprintOverrideSettings
  overrideSettings.stageLimit.set(2)
  overrideSettings.snapToGrid.set(Pos(2, 2))
  overrideSettings.positionOffset.set(Pos(0, 0))
  overrideSettings.additionalWhitelist.set(newLuaSet("steel-chest"))

  const ret = takeStageBlueprint(stage3, player)
  expect(ret).toBe(true)

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(includedEntities.length)
  expect(entities.map((e) => e.position).sort((a, b) => a.x - b.x)).toEqual(
    includedEntities.map((e) => e.position).sort((a, b) => a.x - b.x),
  )
})

test("excludes entities from future blueprints when excludeFromFutureBlueprints is set", () => {
  const [stage1, stage2, stage3] = project.getAllStages()
  const e1 = createEntity(stage1) // should be excluded
  stage1.getSettings().blueprintOverrideSettings.excludeFromFutureBlueprints.set(true)
  const e2 = createEntity(stage2, [1.5, 1.5]) // should be included
  const e3 = createEntity(stage3, [2.5, 2.5]) // should be included

  const stack = player.cursor_stack!

  const ret = takeStageBlueprint(stage3, player)
  expect(ret).toBe(true)

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(2)
  expect(entities.map((e) => e.position).sort((a, b) => a.x - b.x)).toEqual(
    [e2, e3].map((e) => e.position).sort((a, b) => a.x - b.x),
  )

  // should still ben in stage1 blueprint
  const ret2 = takeStageBlueprint(stage1, player)
  expect(ret2).toBe(true)
  const entities2 = stack.get_blueprint_entities()!
  expect(entities2).toHaveLength(1)
  expect(entities2[0].position).toEqual(e1.position)
})

test("includes entity with only unstaged value when stageLimit is active", () => {
  const [stage1, , stage3] = project.getAllStages()

  const e1 = createEntity(stage1, [0.5, 0.5], "fast-inserter")
  const projectEntity = project.content.findCompatibleWithLuaEntity(e1, nil, 1)!
  getProjectServices(project).mutator.setEntityUnstagedValue(projectEntity, 3, {
    items: [simpleInsertPlan(defines.inventory.crafter_input, "iron-ore", 0, 10)],
  })

  const stack = player.cursor_stack!
  const overrides = stage3.getSettings().blueprintOverrideSettings
  overrides.stageLimit.set(1)
  overrides.snapToGrid.set(Pos(2, 2))
  overrides.positionOffset.set(Pos(0, 0))

  const ret = takeStageBlueprint(stage3, player)
  expect(ret).toBe(true)

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0].name).toBe("fast-inserter")
})

test("creates blueprint book with all stages", () => {
  for (const i of $range(1, project.settings.stageCount())) {
    createEntity(project.getStage(i)!, [i + 0.5, i + 0.5])
  }

  const stack = player.cursor_stack!
  submitProjectBlueprintBookTask(project, player)
  on_tick(() => {
    if (isTaskRunning()) return

    expect(stack.is_blueprint_book).toBe(true)
    expect(stack.label).toBe(project.settings.projectName.get())
    const inventory = stack.get_inventory(defines.inventory.item_main)!
    expect(inventory).toHaveLength(4)
    for (const i of $range(1, project.settings.stageCount())) {
      expect(inventory[i - 1].is_blueprint).toBe(true)
      expect(inventory[i - 1].label).toBe(project.settings.getStageName(i))
      const entities = inventory[i - 1].get_blueprint_entities()!
      expect(entities).toHaveLength(i)
      expect(entities[0].name).toBe("iron-chest")
    }

    done()
  })
})

test("exports blueprint book to file", () => {
  const result = exportBlueprintBookToFile(project, player)
  expect(result).toEqual("staged-blueprints/test")

  cancelCurrentTask()
})

describe("an export survives a reload", () => {
  /** Uses every kind of step. */
  function setUpProjectWithAllSteps(): void {
    createEntity(project.getStage(1)!, [0.5, 0.5])
    createEntity(project.getStage(2)!, [1.5, 0.5], "steel-chest")
    project.getStage(2)!.getSettings().blueprintOverrideSettings.stageLimit.set(1)
    const template = project.settings.blueprintBookTemplate
      .getOrCreate(project, project.settings.projectName.get())
      .get_inventory(defines.inventory.item_main)!
    createStageReference(template[0], project.getStage(2)!)
  }

  // Steps directly, as the tick handler catches errors.
  function finishCurrentTask(): void {
    const task = getCurrentTask()!
    while (!task.isDone()) {
      task.getNextStepTitle()
      task.step()
    }
    cancelCurrentTask()
  }

  test("to string", () => {
    setUpProjectWithAllSteps()
    exportBlueprintBookToString(project, player)
  }).after_reload_mods(() => {
    finishCurrentTask()

    const player = game.players[1]
    const window = player.opened as LuaGuiElement
    const exported = new ElementWrapper(window).find("text-box").element.text
    player.opened = nil

    const stack = player.cursor_stack!
    stack.import_stack(exported)
    const entities = stack.get_inventory(defines.inventory.item_main)![0].get_blueprint_entities()!
    expect(entities.map((entity) => entity.name)).toEqual(["steel-chest"])
  })

  test("to file", () => {
    setUpProjectWithAllSteps()
    exportBlueprintBookToFile(project, player)
  }).after_reload_mods(finishCurrentTask)
})

test("creates blueprint book using template", () => {
  for (const i of $range(1, project.settings.stageCount())) {
    createEntity(project.getStage(i)!, [i + 0.5, i + 0.5])
  }
  const templateInv = project.settings.blueprintBookTemplate
    .getOrCreate(project, project.settings.projectName.get())
    .get_inventory(defines.inventory.item_main)!
  const stageMapping = [3, 2, 1, 2, 3]
  for (let i = 0; i < stageMapping.length; i++) {
    if (i >= templateInv.length) templateInv.insert("blueprint")
    createStageReference(templateInv[i], project.getStage(stageMapping[i])!)
  }
  templateInv.insert("deconstruction-planner")

  const stack = player.cursor_stack!
  submitProjectBlueprintBookTask(project, player)
  runEntireCurrentTask()

  // make sure template not changed
  expect(getReferencedStage(templateInv[0])).toBe(project.getStage(3))

  expect(stack.is_blueprint_book).toBe(true)
  expect(stack.label).toBe(project.settings.projectName.get())
  const inventory = stack.get_inventory(defines.inventory.item_main)!
  expect(inventory).toHaveLength(stageMapping.length + 1)
  for (const i of $range(1, stageMapping.length)) {
    const stageNum = stageMapping[i - 1]
    const stack = inventory[i - 1]
    expect(stack.is_blueprint).comment(`Stage ${i}`).toBe(true)
    expect(stack.label).toBe(project.settings.getStageName(stageNum))
    const entities = stack.get_blueprint_entities()!
    expect(entities).comment(`Stage ${i}`).toHaveLength(stageNum)
    expect(entities[0].name).toBe("iron-chest")
  }
  expect(inventory[stageMapping.length].is_deconstruction_item).toBe(true)
})

test("blueprint with unstaged values includes item requests", () => {
  const stage2 = project.getStage(2)!
  const entity = createEntity(stage2, [0.5, 0.5], "fast-inserter")

  // Find the project entity and add unstaged value with item requests
  const projectEntity = project.content.findCompatibleWithLuaEntity(entity, nil, 1)!
  const unstagedValue = {
    items: [simpleInsertPlan(defines.inventory.crafter_input, "iron-ore", 0, 10)],
  }
  projectEntity._asMut().setUnstagedValue(2, unstagedValue)

  const stack = player.cursor_stack!
  const ret = takeStageBlueprint(stage2, player)

  expect(ret).toBe(true)

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0].name).toBe("fast-inserter")

  // Check that item requests were added to the blueprint entity
  expect(entities[0].items).toBeAny()
  expect(entities[0].items![0].id.name).toBe("iron-ore")
})

test("excludes entity marked as excludedFromBlueprints", () => {
  const [stage1] = project.getAllStages()
  const e1 = createEntity(stage1, [0.5, 0.5])
  const e2 = createEntity(stage1, [1.5, 1.5])

  const e1Project = project.content.findCompatibleWithLuaEntity(e1, nil, 1)!
  getProjectServices(project).mutator.setEntityExcludedFromBlueprints(e1Project, 1, true)

  const stack = player.cursor_stack!
  const ret = takeStageBlueprint(stage1, player)
  expect(ret).toBe(true)

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0].position).toEqual(e2.position)
})

test("exclusion at one stage does not affect other stages", () => {
  const [stage1, stage2] = project.getAllStages()
  const e1 = createEntity(stage1, [0.5, 0.5])

  const e1Project = project.content.findCompatibleWithLuaEntity(e1, nil, 1)!
  getProjectServices(project).mutator.setEntityExcludedFromBlueprints(e1Project, 2, true)

  const stack = player.cursor_stack!
  const ret = takeStageBlueprint(stage1, player)
  expect(ret).toBe(true)
  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0].position).toEqual(e1.position)

  const ret2 = takeStageBlueprint(stage2, player)
  expect(ret2).toBe(false)
})

test("does not error when taking empty blueprint", () => {
  const [stage1, stage2] = project.getAllStages()
  createEntity(stage1) // create entity only in stage 1
  stage1.getSettings().blueprintOverrideSettings.excludeFromFutureBlueprints.set(true)

  const stack = player.cursor_stack!
  stage2.getSettings().stageBlueprintSettings.description.set("Test description")

  const ret = takeStageBlueprint(stage2, player)

  expect(stack.is_blueprint_setup()).toBe(false)
  expect(ret).toBe(false)
})
