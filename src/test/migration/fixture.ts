// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

/**
 * Creates the save used by migration tests. This runs inside _old releases_ of this mod, so:
 *
 * - Prefer Factorio calls with `raise_built`. Only import what exists in every supported version.
 * - Use the types below for the old API, not the current ones, as TSTL picks the emitted Lua from types.
 * - Keep all code in this file: `scripts/create-migration-save.ts` copies and hashes only this one.
 *
 * See `agent-docs/Migrations.md`.
 */

import { LuaEntity, LuaPlayer, LuaSurface, MapPosition, PlayerIndex, SurfaceCreateEntity } from "factorio:runtime"
import * as mod_gui from "mod-gui"
import * as BlueprintCreationModule from "../../blueprints/blueprint-creation"
import * as EventsModule from "../../lib/Events"
import * as PlayerProjectDataModule from "../../project/player-project-data"
import * as ProjectModule from "../../project/Project"
import * as PlayerCurrentStageModule from "../../ui/player-current-stage"
import type { FixturePart } from "./fixture-part"

export interface MigrationFixture {
  parts: FixturePart[]
  runningTask?: FixtureTask
}

interface FixtureTask {
  nextIndex: number
}

interface FixtureEntity {
  firstStage: number
  lastStage?: number
  firstValue: { stock_connections?: unknown }
  isNewRollingStock?: true
  isSettingsRemnant?: true
  stageDiffs?: Record<number, { recipe?: unknown }>
}

interface FixtureProperty {
  get(): unknown
  set(value: unknown): void
}

interface FixtureStage {
  getSurface(): LuaSurface
  getSettings(): {
    blueprintOverrideSettings: { appendStageNumbersToIcons: FixtureProperty; icon1: FixtureProperty }
  }
  getBlueprintSettingsView(): { icon1: FixtureProperty }
}

interface FixtureProject {
  settings: { defaultBlueprintSettings: { icon1: FixtureProperty } }
  content: {
    allEntities(): ReadonlyLuaSet<FixtureEntity>
    tiles: { get(x: number, y: number): { values: Record<number, unknown> } | nil }
  }
  getStage(stage: number): FixtureStage | nil
  mergeStage(stage: number): void
  getAllStages(): readonly FixtureStage[]
}

interface FixturePlayerData {
  undoEntries: Record<number, { handlerName?: string }>
  entityToReopen?: LuaEntity
}

declare const storage: {
  migrationFixture?: MigrationFixture
  players: Record<PlayerIndex, FixturePlayerData>
  nilPlaceholder?: object
  worldListenerState: { accumulatedUndoActions?: unknown[] }
  currentTask?: FixtureTask
}

/** Only tells the compiler the type. */
function withOldApi<T>(module: unknown): T {
  return module as T
}

const {
  BlueprintCreationModule: { exportBlueprintBookToString },
  EventsModule: { Events },
  ProjectModule: { createProject },
  PlayerProjectDataModule: { getProjectPlayerData },
  PlayerCurrentStageModule: { teleportToProject },
} = withOldApi<{
  BlueprintCreationModule: {
    exportBlueprintBookToString(this: void, project: FixtureProject, player: LuaPlayer): void
  }
  EventsModule: { Events: { raiseFakeEventNamed(this: void, name: string, data: object): void } }
  ProjectModule: { createProject(this: void, name: string, numStages: number): FixtureProject }
  PlayerProjectDataModule: {
    getProjectPlayerData(this: void, player: PlayerIndex, project: FixtureProject): { moveTargetStage?: number } | nil
  }
  PlayerCurrentStageModule: { teleportToProject(this: void, player: LuaPlayer, project: FixtureProject): void }
}>({
  BlueprintCreationModule,
  EventsModule,
  ProjectModule,
  PlayerProjectDataModule,
  PlayerCurrentStageModule,
})

function build(surface: LuaSurface, args: SurfaceCreateEntity): LuaEntity {
  return (
    surface.create_entity({ force: "player", raise_built: true, ...args }) ??
    error(`Could not create ${serpent.line(args)}`)
  )
}

function setAssemblerRecipe(player: LuaPlayer, surface: LuaSurface, position: MapPosition, recipe: string | nil): void {
  const entity = surface.find_entity("assembling-machine-1", position)!
  entity.set_recipe(recipe)
  Events.raiseFakeEventNamed("on_gui_closed", {
    player_index: player.index,
    entity,
    gui_type: defines.gui_type.entity,
  })
}

function useSelectionTool(player: LuaPlayer, tool: string, entity: LuaEntity): void {
  const { position, surface } = entity
  Events.raiseFakeEventNamed("on_player_selected_area", {
    player_index: player.index,
    item: tool,
    entities: [entity],
    tiles: [],
    surface,
    area: { left_top: position, right_bottom: position },
  })
}

function openAllProjects(player: LuaPlayer): void {
  const name = `${script.mod_name}:all-projects`
  Events.raiseFakeEventNamed("on_gui_click", {
    player_index: player.index,
    element: mod_gui.get_button_flow(player)[name]!,
    button: defines.mouse_button_type.left,
    alt: false,
    control: false,
    shift: false,
  })
  if (!mod_gui.get_frame_flow(player)[name]) error("Expected the list of all projects to be open")
}

function getEntities(project: FixtureProject): FixtureEntity[] {
  return Object.keys(project.content.allEntities())
}

const parts: Record<FixturePart, (player: LuaPlayer) => void> = {
  trains() {
    const project = createProject("trains", 3)
    const surface = project.getStage(1)!.getSurface()
    for (const y of $range(-5, 5, 2)) {
      build(surface, { name: "straight-rail", position: { x: 1, y } })
    }
    build(surface, { name: "locomotive", position: { x: 1, y: 0 } })
    if (!getEntities(project).some((entity) => entity.isNewRollingStock)) error("Expected new rolling stock")
  },

  general(player) {
    const project = createProject("general", 3)
    const [surface1, surface2, surface3] = project.getAllStages().map((stage) => stage.getSurface())

    const assembler = { name: "assembling-machine-1", position: { x: 0.5, y: 0.5 } }
    build(surface1, { ...assembler, recipe: "iron-gear-wheel" })
    setAssemblerRecipe(player, surface2, assembler.position, "copper-cable")
    useSelectionTool(player, "bp100_stage-deconstruct-tool", surface3.find_entity(assembler.name, assembler.position)!)

    build(surface1, { name: "medium-electric-pole", position: { x: 5.5, y: 0.5 } })
    build(surface1, { name: "medium-electric-pole", position: { x: 5.5, y: 3.5 } })

    surface1.set_tiles([{ name: "concrete", position: { x: 10, y: 0 } }], nil, nil, nil, true)
    surface2.set_tiles([{ name: "stone-path", position: { x: 10, y: 0 } }], nil, nil, nil, true)

    project.getStage(2)!.getSettings().blueprintOverrideSettings.appendStageNumbersToIcons.set(false)
  },

  remnants(player) {
    const project = createProject("remnants", 3)
    const [surface1, surface2] = project.getAllStages().map((stage) => stage.getSurface())

    const position = { x: 0.5, y: 0.5 }
    const assembler = build(surface1, { name: "assembling-machine-1", position, recipe: "iron-gear-wheel" })
    setAssemblerRecipe(player, surface2, position, "copper-cable")
    player.mine_entity(assembler, true)

    const pole = build(surface1, { name: "medium-electric-pole", position: { x: 5.5, y: 0.5 } })
    build(surface2, { name: "medium-electric-pole", position: { x: 5.5, y: 3.5 } })
    player.mine_entity(pole, true)

    const numRemnants = getEntities(project).filter((entity) => entity.isSettingsRemnant).length
    if (numRemnants != 2) error(`Expected 2 settings remnants, got ${numRemnants}`)
  },

  /** Staged data that newer versions normalize. */
  stagedData(player) {
    const project = createProject("stagedData", 6)
    const [surface1, surface2] = project.getAllStages().map((stage) => stage.getSurface())

    const chest = { name: "iron-chest", position: { x: 5.5, y: 0.5 } }
    build(surface2, chest)
    const [preview] = surface1.find_entities_filtered({ position: chest.position })
    useSelectionTool(player, "bp100_exclude-from-blueprints-tool", preview)

    // The staged copy tool does not make such a blueprint, but pasting never checked it.
    const assembler = { name: "assembling-machine-1", position: { x: 0.5, y: 0.5 } }
    build(surface2, { ...assembler, recipe: "iron-gear-wheel" })
    const stageInfo = {
      firstStage: 2,
      lastStage: 5,
      firstValue: { name: assembler.name, recipe: "iron-gear-wheel", recipe_quality: "normal" },
      stageDiffs: {
        "2": { recipe: "copper-cable" },
        "3": { recipe: "copper-cable" },
        "4": { recipe: "iron-stick" },
        "6": { recipe: "pipe" },
      },
      stageProperties: { excludedFromBlueprints: { "1": true, "3": true, "6": true } },
    }
    player.teleport(assembler.position, surface2)
    player.cursor_stack!.set_stack("blueprint")
    player.cursor_stack!.set_blueprint_entities([
      { ...assembler, entity_number: 1, recipe: "iron-gear-wheel", tags: { bp100: stageInfo } },
    ])
    player.build_from_cursor({ position: assembler.position })
    player.cursor_stack!.clear()

    if (!getEntities(project).some(({ stageDiffs }) => stageDiffs && table_size(stageDiffs) == 4)) {
      error("Expected the pasted entity to have 4 stage diffs")
    }
  },

  trainCouplings() {
    const project = createProject("trainCouplings", 2)
    const surface = project.getStage(1)!.getSurface()
    for (const y of $range(-13, 13, 2)) {
      build(surface, { name: "straight-rail", position: { x: 1, y } })
    }
    const y = [-7, 0, 7]
    y.forEach((y) => build(surface, { name: "cargo-wagon", position: { x: 1, y } }))
    // Saves the couplings, which do not exist yet when each wagon is built.
    for (const entity of surface.find_entities_filtered({ name: "cargo-wagon" })) {
      Events.raiseFakeEventNamed("on_gui_closed", { player_index: 1, entity, gui_type: defines.gui_type.entity })
    }
    const numCoupled = getEntities(project).filter((entity) => entity.firstValue.stock_connections).length
    if (numCoupled != y.length) error(`Expected ${y.length} saved train couplings, got ${numCoupled}`)
  },

  mergedStage(player) {
    const project = createProject("mergedStage", 3)
    const [surface1, surface2] = project.getAllStages().map((stage) => stage.getSurface())
    const chest = { name: "iron-chest", position: { x: 0.5, y: 0.5 } }
    build(surface1, chest)
    useSelectionTool(player, "bp100_stage-deconstruct-tool", surface2.find_entity(chest.name, chest.position)!)
    project.mergeStage(1)
    const [{ firstStage, lastStage }] = getEntities(project)
    if (lastStage != firstStage - 1) error(`Expected the last stage to be before the first, got ${lastStage}`)
  },

  /** As when rebuilding a stage, or migrating a save from before 2.14, did not draw them. */
  missingHighlights(player) {
    const project = createProject("missingHighlights", 2)
    const [surface1, surface2] = project.getAllStages().map((stage) => stage.getSurface())
    const position = { x: 0.5, y: 0.5 }
    build(surface1, { name: "assembling-machine-1", position, recipe: "iron-gear-wheel" })
    setAssemblerRecipe(player, surface2, position, "copper-cable")
    const highlights = surface2.find_entities_filtered({ type: "highlight-box" })
    if (highlights.length != 1) error(`Expected 1 highlight, got ${highlights.length}`)
    highlights[0].destroy()
  },

  /**
   * A move that is not in an undo item yet, as the event for the selected area is missing. Also an entity whose window
   * is about to be opened again.
   */
  filteredMove(player) {
    const project = createProject("filteredMove", 3)
    const chest = build(project.getStage(1)!.getSurface(), { name: "iron-chest", position: { x: 0.5, y: 0.5 } })
    getProjectPlayerData(player.index, project)!.moveTargetStage = 2
    player.cursor_stack!.set_stack("bp100_filtered-stage-move-tool")
    Events.raiseFakeEventNamed("on_marked_for_deconstruction", { entity: chest, player_index: player.index })
    player.cursor_stack!.clear()
    storage.players[player.index].entityToReopen = chest
    if (storage.worldListenerState.accumulatedUndoActions?.length != 1) error("Expected 1 accumulated undo action")
  },

  /** In a stage diff, a tile, and a blueprint setting. */
  nilValues(player) {
    const project = createProject("nilValues", 3)
    const [surface1, surface2] = project.getAllStages().map((stage) => stage.getSurface())

    const position = { x: 0.5, y: 0.5 }
    build(surface1, { name: "assembling-machine-1", position, recipe: "iron-gear-wheel" })
    setAssemblerRecipe(player, surface2, position, nil)

    surface1.set_tiles([{ name: "concrete", position: { x: 10, y: 0 } }], nil, nil, nil, true)
    surface2.set_tiles([{ name: "lab-dark-1", position: { x: 10, y: 0 } }], nil, nil, nil, true)

    const stage2 = project.getStage(2)!
    project.settings.defaultBlueprintSettings.icon1.set({ type: "item", name: "iron-plate" })
    stage2.getBlueprintSettingsView().icon1.set(nil)

    const { nilPlaceholder } = storage
    function checkIsNilPlaceholder(where: string, value: unknown) {
      if (!nilPlaceholder || value != nilPlaceholder) error(`Expected the nil placeholder in the ${where}`)
    }
    checkIsNilPlaceholder("stage diff", getEntities(project)[0].stageDiffs?.[2]?.recipe)
    checkIsNilPlaceholder("tile", project.content.tiles.get(10, 0)?.values[2])
    checkIsNilPlaceholder("blueprint setting", stage2.getSettings().blueprintOverrideSettings.icon1.get())
  },

  player(player) {
    teleportToProject(player, createProject("player", 3))
    openAllProjects(player)
  },

  /** The task runs one step before the save is made. */
  runningTask(player) {
    exportBlueprintBookToString(createProject("runningTask", 3), player)
    if (storage.currentTask?.nextIndex != 0) error("Expected a task that has not started")
  },

  /** No later part can add an undo item, as this one must stay the newest. */
  oldUndoItem(player) {
    const project = createProject("oldUndoItem", 3)
    const inserter = build(project.getStage(1)!.getSurface(), { name: "inserter", position: { x: 0.5, y: 0.5 } })
    useSelectionTool(player, "bp100_force-delete-tool", inserter)
    const { undoEntries } = storage.players[player.index]
    if (!Object.values(undoEntries).some((entry) => entry.handlerName)) error("Expected an old undo entry")
  },
}

commands.add_command("create-migration-fixture", "", ({ parameter }) => {
  const requestedParts = (parameter ?? "").split(" ")
  for (const part of requestedParts) {
    if (!(part in parts)) error(`Unknown fixture part: ${part}`)
  }

  const player = game.players[1]
  // Saving with the editor controller crashes Factorio, and the character controller can't create undo entries.
  player.character?.destroy()
  player.set_controller({ type: defines.controllers.god })
  game.tick_paused = false
  game.forces.player.research_all_technologies()

  const createdParts: FixturePart[] = []
  for (const [part, create] of pairs(parts)) {
    if (!requestedParts.includes(part)) continue
    create(player)
    createdParts.push(part)
  }

  storage.migrationFixture = { parts: createdParts, runningTask: storage.currentTask }
  game.server_save("migration-fixture")
})
