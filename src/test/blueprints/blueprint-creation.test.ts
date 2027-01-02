// Copyright (c) 2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BlueprintEntity, LuaEntity, LuaGuiElement, LuaPlayer, MapPosition, MapPositionArray } from "factorio:runtime"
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
import { getPlayer } from "../../lib/test/misc"
import { ProjectEntity, StageNumber } from "../../project/content/ProjectEntity"
import { luaEntityPossiblyUpdated } from "../../project/event-handlers"
import { _deleteAllProjects, createProject, Project, Stage } from "../../project/Project"
import { getProjectServices } from "../../project/project-services"
import { simpleInsertPlan } from "../entity/entity-util"

let project: Project
let player: LuaPlayer
before_each(() => {
  project = createProject("test", 4)
  player = getPlayer()
})

after_each(() => {
  _deleteAllProjects()
  getPlayer().cursor_stack?.clear()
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

function createEntityInEachStage(): void {
  for (const i of $range(1, project.settings.stageCount())) {
    createEntity(project.getStage(i)!, [i + 0.5, i + 0.5])
  }
}

function getProjectEntity(luaEntity: LuaEntity, stage: StageNumber = 1): ProjectEntity {
  return project.content.findCompatibleWithLuaEntity(luaEntity, nil, stage)!
}

function getSortedPositions(entities: { position: MapPosition }[]): MapPosition[] {
  return entities.map((e) => e.position).sort((a, b) => a.x - b.x)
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

test("takes a single blueprint using stage settings", () => {
  project.settings.defaultBlueprintSettings.snapToGrid.set(Pos(2, 3))
  project.settings.defaultBlueprintSettings.positionRelativeToGrid.set(Pos(4, 5))
  project.settings.defaultBlueprintSettings.appendStageNumbersToIcons.set(true)
  const stage = project.getStage(1)!
  stage.getSettings().stageBlueprintSettings.description.set("Test")

  const stack = player.cursor_stack!
  expect(takeStageBlueprint(stage, player)).toBe(false)

  createEntity(stage)

  expect(takeStageBlueprint(stage, player)).toBe(true)

  expect(stack.blueprint_snap_to_grid).toEqual(Pos(2, 3))
  expect(stack.blueprint_position_relative_to_grid).toEqual(Pos(4, 5))
  expect(stack.label).toBe(project.settings.getStageName(1))
  expect(stack.blueprint_description).toBe("Test")

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0].name).toBe("iron-chest")

  expect(stack.preview_icons).toMatchTable([{ index: 1, signal: { type: "virtual", name: "signal-1" } }])
})

describe("customBlueprintName", () => {
  test("sets the blueprint label", () => {
    const stage = project.getStage(1)!
    createEntity(stage)

    const stack = player.cursor_stack!
    takeStageBlueprint(stage, player)
    expect(stack.label).toBe(project.settings.getStageName(1))

    stage.getSettings().blueprintOverrideSettings.customBlueprintName.set("")
    takeStageBlueprint(stage, player)
    // Factorio treats empty string label as nil
    expect(stack.label).toBeNil()

    stage.getSettings().blueprintOverrideSettings.customBlueprintName.set("My Custom Name")
    takeStageBlueprint(stage, player)
    expect(stack.label).toBe("My Custom Name")
  })
})

test("includes only entities present in last x stages or in additionalWhitelist when stageLimit set", () => {
  const [stage1, stage2, stage3, stage4] = project.getAllStages()

  createEntity(stage1) // not included
  const changedInStage2 = createEntity(stage1, [1.5, 1.5])
  const worldEntityInStage2 = project.getWorldEntities().getWorldEntity(getProjectEntity(changedInStage2), 2)!
  worldEntityInStage2.get_inventory(defines.inventory.chest)!.set_bar(3)
  luaEntityPossiblyUpdated(worldEntityInStage2, nil)
  const addedInStage2 = createEntity(stage2, [2.5, 2.5])
  const addedInStage3 = createEntity(stage3, [3.5, 3.5])
  createEntity(stage4, [4.5, 4.5]) // not included

  const whitelisted = createEntity(stage1, [5.5, 5.5], "steel-chest")

  const wiredToAddedInStage3 = createEntity(stage1, [6.5, 6.5], "iron-chest")
  getProjectServices(project).mutator.addWireConnection({
    fromEntity: getProjectEntity(wiredToAddedInStage3),
    toEntity: getProjectEntity(addedInStage3, 3),
    fromId: defines.wire_connector_id.circuit_red,
    toId: defines.wire_connector_id.circuit_red,
  })

  const poleInStage3 = createEntity(stage3, [7.5, 7.5], "small-electric-pole")
  const poleConnectedToStage3 = createEntity(stage1, [8.5, 8.5], "small-electric-pole")
  getProjectServices(project).mutator.addWireConnection({
    fromEntity: getProjectEntity(poleInStage3),
    toEntity: getProjectEntity(poleConnectedToStage3),
    fromId: defines.wire_connector_id.pole_copper,
    toId: defines.wire_connector_id.pole_copper,
  })

  createEntity(stage1, [20.5, 20.5], "small-electric-pole") // not included, no connections

  const includedEntities = [
    changedInStage2,
    addedInStage2,
    addedInStage3,
    whitelisted,
    wiredToAddedInStage3,
    poleInStage3,
    poleConnectedToStage3,
  ]

  const stack = player.cursor_stack!
  const overrideSettings = stage3.getSettings().blueprintOverrideSettings
  overrideSettings.stageLimit.set(2)
  overrideSettings.snapToGrid.set(Pos(2, 2))
  overrideSettings.positionOffset.set(Pos(0, 0))
  overrideSettings.additionalWhitelist.set(newLuaSet("steel-chest"))

  expect(takeStageBlueprint(stage3, player)).toBe(true)

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(includedEntities.length)
  expect(getSortedPositions(entities)).toEqual(getSortedPositions(includedEntities))
})

test("excludes entities from future blueprints when excludeFromFutureBlueprints is set", () => {
  const [stage1, stage2, stage3] = project.getAllStages()
  const inStage1 = createEntity(stage1)
  stage1.getSettings().blueprintOverrideSettings.excludeFromFutureBlueprints.set(true)
  const inStage2 = createEntity(stage2, [1.5, 1.5])
  const inStage3 = createEntity(stage3, [2.5, 2.5])

  const stack = player.cursor_stack!

  expect(takeStageBlueprint(stage3, player)).toBe(true)

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(2)
  expect(getSortedPositions(entities)).toEqual(getSortedPositions([inStage2, inStage3]))

  expect(takeStageBlueprint(stage1, player)).toBe(true)
  const entities2 = stack.get_blueprint_entities()!
  expect(entities2).toHaveLength(1)
  expect(entities2[0].position).toEqual(inStage1.position)
})

test("includes entity with only unstaged value when stageLimit is active", () => {
  const [stage1, , stage3] = project.getAllStages()

  const projectEntity = getProjectEntity(createEntity(stage1, [0.5, 0.5], "fast-inserter"))
  getProjectServices(project).mutator.setEntityUnstagedValue(projectEntity, 3, {
    items: [simpleInsertPlan(defines.inventory.crafter_input, "iron-ore", 0, 10)],
  })

  const stack = player.cursor_stack!
  const overrides = stage3.getSettings().blueprintOverrideSettings
  overrides.stageLimit.set(1)
  overrides.snapToGrid.set(Pos(2, 2))
  overrides.positionOffset.set(Pos(0, 0))

  expect(takeStageBlueprint(stage3, player)).toBe(true)

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0].name).toBe("fast-inserter")
})

test("creates blueprint book with all stages", () => {
  createEntityInEachStage()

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
  expect(result).toBe("staged-blueprints/test")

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

    const player = getPlayer()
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
  createEntityInEachStage()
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

test("includes item requests from unstaged values", () => {
  const stage2 = project.getStage(2)!
  const projectEntity = getProjectEntity(createEntity(stage2, [0.5, 0.5], "fast-inserter"))
  const unstagedValue = {
    items: [simpleInsertPlan(defines.inventory.crafter_input, "iron-ore", 0, 10)],
  }
  projectEntity._asMut().setUnstagedValue(2, unstagedValue)

  const stack = player.cursor_stack!
  expect(takeStageBlueprint(stage2, player)).toBe(true)

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0].name).toBe("fast-inserter")

  expect(entities[0].items).toBeAny()
  expect(entities[0].items![0].id.name).toBe("iron-ore")
})

test("excludes entity marked as excludedFromBlueprints", () => {
  const [stage1] = project.getAllStages()
  const excluded = createEntity(stage1, [0.5, 0.5])
  const included = createEntity(stage1, [1.5, 1.5])

  getProjectServices(project).mutator.setEntityExcludedFromBlueprints(getProjectEntity(excluded), 1, true)

  const stack = player.cursor_stack!
  expect(takeStageBlueprint(stage1, player)).toBe(true)

  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0].position).toEqual(included.position)
})

test("exclusion at one stage does not affect other stages", () => {
  const [stage1, stage2] = project.getAllStages()
  const entity = createEntity(stage1, [0.5, 0.5])

  getProjectServices(project).mutator.setEntityExcludedFromBlueprints(getProjectEntity(entity), 2, true)

  const stack = player.cursor_stack!
  expect(takeStageBlueprint(stage1, player)).toBe(true)
  const entities = stack.get_blueprint_entities()!
  expect(entities).toHaveLength(1)
  expect(entities[0].position).toEqual(entity.position)

  expect(takeStageBlueprint(stage2, player)).toBe(false)
})

test("does not error when taking empty blueprint", () => {
  const [stage1, stage2] = project.getAllStages()
  createEntity(stage1)
  stage1.getSettings().blueprintOverrideSettings.excludeFromFutureBlueprints.set(true)

  const stack = player.cursor_stack!
  stage2.getSettings().stageBlueprintSettings.description.set("Test description")

  expect(takeStageBlueprint(stage2, player)).toBe(false)
  expect(stack.is_blueprint_setup()).toBe(false)
})
