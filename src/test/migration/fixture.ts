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
import { createProject } from "../../project/Project"
import { toggleAllProjects } from "../../ui/AllProjects"
import { teleportToProject } from "../../ui/player-current-stage"

/** Each part creates one project, with the same name as the part. */
export type FixturePart = "trains" | "general" | "remnants" | "player"

export interface MigrationFixture {
  parts: FixturePart[]
}

declare const storage: {
  migrationFixture?: MigrationFixture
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

  // Before "player", which needs its undo item to stay the newest.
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
