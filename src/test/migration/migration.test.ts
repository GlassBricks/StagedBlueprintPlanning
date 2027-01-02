// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { AssemblingMachineBlueprintEntity, InserterBlueprintEntity } from "factorio:runtime"
import * as mod_gui from "mod-gui"
import expect from "tstl-expect"
import { Prototypes } from "../../constants"
import { getPlayerData } from "../../lib"
import { Pos, Position } from "../../lib/geometry"
import { isTaskRunning } from "../../lib/task"
import { ElementWrapper } from "../../lib/test/gui"
import { getPlayer } from "../../lib/test/misc"
import { _assertCorrect } from "../../project/content/ProjectContent"
import { EntityId, ProjectEntity } from "../../project/content/ProjectEntity"
import { getAllProjects, getStageAtSurface, Project } from "../../project/Project"
import { getProjectServices } from "../../project/project-services"
import { HighlightTypes } from "../../project/world/world-entity-types"
import { AllProjectsName } from "../../ui/gui/gui-constants"
import { ModButtonName } from "../../ui/gui/mod-button"
import { applyDiffViaWorld, assertEntityCorrect } from "../integration/integration-test-util"
import { pressUndo } from "../undo-util"
import type { MigrationFixture } from "./fixture"
import type { FixturePart } from "./fixture-part"

declare const storage: {
  migrationFixture?: MigrationFixture
  players: GlobalPlayerData
  nilPlaceholder?: unknown
  worldListenerState: { accumulatedUndoActions?: unknown }
}

function getFixture(): MigrationFixture {
  return storage.migrationFixture ?? error("Not a migration fixture save. Use `bun run test:migration`.")
}

function testPart(part: FixturePart, name: string, check: (project: Project) => void): void {
  test(`${part}: ${name}`, () => {
    if (!getFixture().parts.includes(part)) {
      log(`Skipped: this save has no "${part}" part`)
      return
    }
    const project = getAllProjects().find((p) => p.settings.projectName.get() == part)
    check(project ?? error(`Project "${part}" is missing`))
  })
}

function findEntity<T extends ProjectEntity>(project: Project, name: string, position: Position): T {
  const entity = project.content.findCompatibleEntity(name, position, nil, 1)
  return (entity ?? error(`No ${name} in ${project.settings.projectName.get()}`)) as T
}

function getAssembler(project: Project): ProjectEntity<AssemblingMachineBlueprintEntity> {
  return findEntity(project, "assembling-machine-1", Pos(0.5, 0.5))
}

function assertNoOrphanedWorldObjects(project: Project): void {
  const { entityStorage } = getProjectServices(project).worldPresentation
  const { data } = entityStorage as unknown as { data: ReadonlyLuaMap<ProjectEntity, unknown> }
  for (const [entity] of data) expect(project.content.hasEntity(entity)).toBe(true)
}

function assertProjectCorrect(project: Project): void {
  for (const stage of project.getAllStages()) {
    const surface = stage.getSurface()
    expect(surface.valid).toBe(true)
    expect(getStageAtSurface(surface.index)).toBe(stage)
  }
  _assertCorrect(project.content)
  assertNoOrphanedWorldObjects(project)
  for (const entity of project.content.allEntities()) {
    assertEntityCorrect(project, entity, false, getProjectServices(project).worldPresentation)
  }
}

// These share one world, and run in order.
tags("migration")
describe("migrated save", () => {
  test("has fixture parts", () => {
    expect(getFixture().parts.length).toBeGreaterThan(0)
  })

  testPart("trains", "isNewRollingStock is removed", (project) => {
    const locomotive = findEntity(project, "locomotive", Pos(1, 0))
    expect((locomotive as { isNewRollingStock?: true }).isNewRollingStock).toBeNil()
  })

  testPart("general", "entity changes are kept", (project) => {
    const assembler = getAssembler(project)
    expect(assembler.getValueAtStage(1)?.recipe).toBe("iron-gear-wheel")
    expect(assembler.getValueAtStage(2)?.recipe).toBe("copper-cable")
    expect(assembler.lastStage).toBe(2)

    const pole1 = findEntity(project, "medium-electric-pole", Pos(5.5, 0.5))
    const pole2 = findEntity(project, "medium-electric-pole", Pos(5.5, 3.5))
    expect(pole1.wireConnections?.get(pole2)).toBeAny()
  })

  testPart("general", "tiles and blueprint settings are kept", (project) => {
    const tile = project.content.tiles.get(10, 0)!
    expect(tile.getTileAtStage(1)).toBe("concrete")
    expect(tile.getTileAtStage(2)).toBe("stone-path")

    const appendsNumbers = project
      .getAllStages()
      .map((stage) => stage.getBlueprintSettingsView().appendStageNumbersToIcons.get())
    expect(appendsNumbers).toEqual([true, false, true])
  })

  test("project services are not stored", () => {
    for (const project of getAllProjects()) {
      const { actions, worldPresentation } = project as unknown as Record<string, unknown>
      const { observer, batchDepth } = project.content as unknown as Record<string, unknown>
      const stageActions = project.getAllStages().map((stage) => (stage as { actions?: unknown }).actions)
      expect([actions, worldPresentation, observer, batchDepth, ...stageActions]).toEqual([])
    }
  })

  test("projects no longer have their own stage events", () => {
    for (const project of getAllProjects()) {
      const { stageAdded, preStageDeleted, stageDeleted } = project as unknown as Record<string, unknown>
      expect([stageAdded, preStageDeleted, stageDeleted]).toEqual([])
    }
  })

  testPart("remnants", "settings remnants are deleted, with their wires and world objects", (project) => {
    const pole = findEntity(project, "medium-electric-pole", Pos(5.5, 3.5))
    expect(project.content.allEntities()).toEqual([pole])
    expect(pole.wireConnections).toBeNil()

    const entityNames = project.getAllStages().map((stage) =>
      stage
        .getSurface()
        .find_entities()
        .map((entity) => entity.name),
    )
    const { name } = pole.firstValue
    expect(entityNames).toEqual([[Prototypes.PreviewEntityPrefix + name], [name], [name]])
  })

  testPart("stagedData", "redundant and out of range staged data is removed", (project) => {
    const wp = getProjectServices(project).worldPresentation
    const stages = [1, 2, 3, 4, 5, 6]
    const stagesWithHighlight = (entity: ProjectEntity, type: keyof HighlightTypes) =>
      stages.filter((stage) => wp.entityStorage.get(entity, type, stage) != nil)

    const assembler = getAssembler(project)
    expect(assembler.firstStage).toBe(2)
    expect(assembler.lastStage).toBe(5)
    expect(stages.map((stage) => assembler.getValueAtStage(stage)?.recipe ?? "none")).toEqual([
      "none",
      "copper-cable",
      "copper-cable",
      "iron-stick",
      "iron-stick",
      "none",
    ])
    expect(assembler.stageDiffs).toEqual({ 4: { recipe: "iron-stick", recipe_quality: "normal" } })
    expect(assembler.getPropertyAllStages("excludedFromBlueprints")).toEqual({ 3: true })
    expect(stagesWithHighlight(assembler, "configChangedHighlight")).toEqual([4])
    expect(stagesWithHighlight(assembler, "configChangedLaterHighlight")).toEqual([2, 3])
    expect(stagesWithHighlight(assembler, "excludedFromBlueprintsHighlight")).toEqual([3])

    const chest = findEntity(project, "iron-chest", Pos(5.5, 0.5))
    expect(chest.getPropertyAllStages("excludedFromBlueprints")).toBeNil()
    expect(stagesWithHighlight(chest, "excludedFromBlueprintsHighlight")).toEqual([])
  })

  testPart("trainCouplings", "saved train couplings are removed", (project) => {
    const wagons = project.content.allEntities().filter((entity) => entity.isMovable())
    expect(wagons).toHaveLength(3)
    for (const { firstValue } of wagons) {
      expect((firstValue as { stock_connections?: unknown }).stock_connections).toBeNil()
    }
    const [wagon] = project.getStage(1)!.getSurface().find_entities_filtered({ name: "cargo-wagon" })
    expect(wagon.train!.carriages).toHaveLength(3)
  })

  testPart("mergedStage", "an entity that was only in the merged stage has a valid last stage", (project) => {
    const chest = findEntity(project, "iron-chest", Pos(0.5, 0.5))
    expect(chest.firstStage).toBe(1)
    expect(chest.lastStage).toBe(1)
  })

  testPart("missingHighlights", "highlights are drawn again", (project) => {
    const { entityStorage } = getProjectServices(project).worldPresentation
    expect(entityStorage.get(getAssembler(project), "configChangedHighlight", 2)).toBeAny()
  })

  testPart("filteredMove", "a move that is not in an undo item yet is dropped", (project) => {
    expect(findEntity(project, "iron-chest", Pos(0.5, 0.5)).firstStage).toBe(2)
    expect(storage.worldListenerState.accumulatedUndoActions).toBeNil()
  })

  testPart("filteredMove", "an entity to reopen is no longer in player data", () => {
    const playerData = getPlayerData(getPlayer().index) as { entityToReopen?: unknown }
    expect(playerData.entityToReopen).toBeNil()
  })

  testPart("nilValues", "nil in a stage diff, a tile and a blueprint setting is kept", (project) => {
    const nilValue = { __nil: true }
    const assembler = getAssembler(project)
    expect(assembler.getValueAtStage(1)?.recipe).toBe("iron-gear-wheel")
    expect(assembler.getValueAtStage(2)?.recipe).toBeNil()
    expect((assembler.stageDiffs?.[2] as { recipe?: unknown }).recipe).toEqual(nilValue)

    const tile = project.content.tiles.get(10, 0)!
    expect(tile.getTileAtStage(1)).toBe("concrete")
    expect(tile.getTileAtStage(2)).toBeNil()
    expect(tile.values).toEqual({ 1: "concrete", 2: nilValue })

    const icons = project.getAllStages().map((stage) => stage.getBlueprintSettingsView().icon1.get()?.name ?? "none")
    expect(icons).toEqual(["iron-plate", "none", "iron-plate"])

    expect(storage.nilPlaceholder).toBeNil()
  })

  testPart("player", "GUI elements are moved out of player data", () => {
    for (const [, data] of pairs(storage.players)) {
      expect((data as { guiElements?: unknown }).guiElements).toBeNil()
    }
  })

  testPart("runningTask", "a running task is cancelled before its next step", () => {
    expect(isTaskRunning()).toBe(false)
    expect(getFixture().runningTask!.nextIndex).toBe(1)
  })

  test("entity ids are unique in the save", () => {
    const entities = getAllProjects().flatMap((project) => project.content.allEntities())
    const ids = new LuaSet<EntityId>()
    for (const { id } of entities) ids.add(id)
    expect(table_size(ids)).toBe(entities.length)
  })

  test("all projects are correct", () => {
    for (const project of getAllProjects()) assertProjectCorrect(project)
  })

  testPart("general", "a new entity gets an unused id", (project) => {
    const surface = project.getStage(1)!.getSurface()
    surface.create_entity({ name: "iron-chest", position: Pos(-5.5, 0.5), force: "player", raise_built: true })
    findEntity(project, "iron-chest", Pos(-5.5, 0.5))
    assertProjectCorrect(project)
  })

  testPart("player", "mod button from before migrating still works", (project) => {
    const player = getPlayer()
    expect(getStageAtSurface(player.surface_index)?.project).toBe(project)
    const otherProject = getAllProjects().find((p) => p != project)!

    new ElementWrapper(mod_gui.get_button_flow(player)[ModButtonName]!).click()
    new ElementWrapper(mod_gui.get_frame_flow(player)[AllProjectsName]!)
      .find("button", (button) => button.caption == otherProject.settings.projectName.get())
      .click()

    expect(getStageAtSurface(player.surface_index)?.project).toBe(otherProject)
  })

  testPart(
    "oldUndoItem",
    "an undo item from before migrating does nothing, and new entries do not reuse its index",
    (project) => {
      const player = getPlayer()
      const { undoEntries, nextUndoEntryIndex } = getPlayerData(player.index)
      expect(undoEntries).toEqual({})
      expect(nextUndoEntryIndex).toBeGreaterThan(1)

      expect(project.content.countNumEntities()).toBe(0)
      pressUndo(player)
      expect(project.content.countNumEntities()).toBe(0)
    },
  )

  testPart("player", "builds and edits an entity", (project) => {
    const surface = project.getStage(1)!.getSurface()
    surface.create_entity({ name: "inserter", position: Pos(0.5, 0.5), force: "player", raise_built: true })

    const inserter = findEntity<ProjectEntity<InserterBlueprintEntity>>(project, "inserter", Pos(0.5, 0.5))
    applyDiffViaWorld(getProjectServices(project).worldPresentation, inserter, 2, (entity) => {
      entity.inserter_stack_size_override = 2
    })
    expect(
      getProjectServices(project).worldPresentation.getWorldEntity(inserter, 3)!.inserter_stack_size_override,
    ).toBe(2)
    assertProjectCorrect(project)
  })

  testPart("general", "inserts a stage", (project) => {
    project.insertStage(2)

    expect(project.settings.stageCount()).toBe(4)
    const assembler = getAssembler(project)
    expect(assembler.getValueAtStage(2)?.recipe).toBe("iron-gear-wheel")
    expect(assembler.getValueAtStage(3)?.recipe).toBe("copper-cable")
    expect(assembler.lastStage).toBe(3)
    expect(project.content.tiles.get(10, 0)!.getTileAtStage(3)).toBe("stone-path")
    assertProjectCorrect(project)
  })
})
