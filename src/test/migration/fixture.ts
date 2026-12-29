// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

/**
 * Creates the save used by migration tests. This runs inside _old releases_ of this mod, so:
 *
 * - Prefer Factorio calls with `raise_built`. Only import what exists in every supported version.
 * - Keep everything in this file: `scripts/migration-release.ts` copies and hashes only this one.
 *
 * See `agent-docs/Migrations.md`.
 */

import { LuaEntity, LuaPlayer, LuaSurface, MapPosition, SurfaceCreateEntity } from "factorio:runtime"
import { Prototypes } from "../../constants"
import { Events } from "../../lib/Events"
import { getProjectPlayerData } from "../../project/player-project-data"
import { createProject } from "../../project/Project"
import { toggleAllProjects } from "../../ui/AllProjects"
import { teleportToProject } from "../../ui/player-current-stage"

/** Each part creates one project, with the same name as the part. */
export type FixturePart = "trains" | "general" | "remnants" | "stagedData" | "filteredMove" | "player"

export interface MigrationFixture {
  parts: FixturePart[]
}

declare const storage: {
  migrationFixture?: MigrationFixture
  worldListenerState: { accumulatedUndoActions?: unknown[] }
}

function build(surface: LuaSurface, args: SurfaceCreateEntity): LuaEntity {
  return (
    surface.create_entity({ force: "player", raise_built: true, ...args }) ??
    error(`Could not create ${serpent.line(args)}`)
  )
}

function setAssemblerRecipe(player: LuaPlayer, surface: LuaSurface, position: MapPosition, recipe: string): void {
  const entity = surface.find_entity("assembling-machine-1", position)!
  entity.set_recipe(recipe)
  Events.raiseFakeEventNamed("on_gui_closed", {
    player_index: player.index,
    entity,
    gui_type: defines.gui_type.entity,
  })
}

function useSelectionTool(player: LuaPlayer, tool: Prototypes, entity: LuaEntity): void {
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

const parts: Record<FixturePart, (player: LuaPlayer) => void> = {
  trains() {
    const surface = createProject("trains", 3).getStage(1)!.getSurface()
    for (const y of $range(-5, 5, 2)) {
      build(surface, { name: "straight-rail", position: { x: 1, y } })
    }
    build(surface, { name: "locomotive", position: { x: 1, y: 0 } })
  },

  general(player) {
    const project = createProject("general", 3)
    const [surface1, surface2, surface3] = project.getAllStages().map((stage) => stage.getSurface())

    const assembler = { name: "assembling-machine-1", position: { x: 0.5, y: 0.5 } }
    build(surface1, { ...assembler, recipe: "iron-gear-wheel" })
    setAssemblerRecipe(player, surface2, assembler.position, "copper-cable")
    useSelectionTool(player, Prototypes.StageDeconstructTool, surface3.find_entity(assembler.name, assembler.position)!)

    build(surface1, { name: "medium-electric-pole", position: { x: 5.5, y: 0.5 } })
    build(surface1, { name: "medium-electric-pole", position: { x: 5.5, y: 3.5 } })

    surface1.set_tiles([{ name: "concrete", position: { x: 10, y: 0 } }], nil, nil, nil, true)
    surface2.set_tiles([{ name: "stone-path", position: { x: 10, y: 0 } }], nil, nil, nil, true)

    project.getStage(2)!.getSettings().blueprintOverrideSettings.appendStageNumbersToIcons.set(false)
  },

  // This and "stagedData" are before "player", which needs its undo item to stay the newest.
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

    const entities = Object.keys(project.content.allEntities()) as { isSettingsRemnant?: true }[]
    const numRemnants = entities.filter((entity) => entity.isSettingsRemnant).length
    if (numRemnants != 2) error(`Expected 2 settings remnants, got ${numRemnants}`)
  },

  /** Staged data that newer versions clean up. */
  stagedData(player) {
    const project = createProject("stagedData", 6)
    const [surface1, surface2] = project.getAllStages().map((stage) => stage.getSurface())

    const chest = { name: "iron-chest", position: { x: 5.5, y: 0.5 } }
    build(surface2, chest)
    const [preview] = surface1.find_entities_filtered({ position: chest.position })
    useSelectionTool(player, Prototypes.ExcludeFromBlueprintsTool, preview)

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

    const entities = Object.keys(project.content.allEntities()) as { stageDiffs?: Record<number, unknown> }[]
    if (!entities.some(({ stageDiffs }) => stageDiffs && table_size(stageDiffs) == 4)) {
      error("Expected the pasted entity to have 4 stage diffs")
    }
  },

  /** A move that is not in an undo item yet, as the event for the selected area is missing. */
  filteredMove(player) {
    const project = createProject("filteredMove", 3)
    const chest = build(project.getStage(1)!.getSurface(), { name: "iron-chest", position: { x: 0.5, y: 0.5 } })
    getProjectPlayerData(player.index, project)!.moveTargetStage = 2
    player.cursor_stack!.set_stack(Prototypes.FilteredStageMoveTool)
    Events.raiseFakeEventNamed("on_marked_for_deconstruction", { entity: chest, player_index: player.index })
    player.cursor_stack!.clear()
    if (storage.worldListenerState.accumulatedUndoActions?.length != 1) error("Expected 1 accumulated undo action")
  },

  player(player) {
    const project = createProject("player", 3)
    const inserter = build(project.getStage(1)!.getSurface(), { name: "inserter", position: { x: 0.5, y: 0.5 } })
    teleportToProject(player, project)
    toggleAllProjects(player)
    useSelectionTool(player, Prototypes.ForceDeleteTool, inserter)
  },
}

commands.add_command("create-migration-fixture", "", () => {
  const player = game.players[1]
  // Saving with the editor controller crashes Factorio, and the character controller can't create undo entries.
  player.character?.destroy()
  player.set_controller({ type: defines.controllers.god })
  game.tick_paused = false
  game.forces.player.research_all_technologies()

  for (const [, create] of pairs(parts)) create(player)

  storage.migrationFixture = { parts: Object.keys(parts) as FixturePart[] }
  game.server_save("migration-fixture")
})
