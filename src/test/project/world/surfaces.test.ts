// Copyright (c) 2024-2025 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaSurface, MapGenSettings } from "factorio:runtime"
import expect from "tstl-expect"
import { asMutable, deepCopy, Mutable } from "../../../lib"
import { createProject, Project } from "../../../project/Project"
import {
  applySurfaceSettings,
  NormalSurfaceSettings,
  readSurfaceSettings,
  type SurfaceSettings,
  syncMapGenSettings,
} from "../../../project/world/surfaces"

describe("surface settings", () => {
  let surface: LuaSurface
  before_each(() => {
    surface = game.create_surface("test-surface")
  })
  after_each(() => {
    game.delete_surface(surface)
  })

  test("applySurfaceSettings() applies settings with planet", () => {
    const nauvis = prototypes.space_location["nauvis"]
    const mapGenSettings: Mutable<MapGenSettings> = asMutable(deepCopy(nauvis.map_gen_settings!))
    mapGenSettings.seed = 99999

    const settings: SurfaceSettings = {
      type: "normal",
      map_gen_settings: mapGenSettings,
      planet: "nauvis",
      generate_with_lab_tiles: false,
      ignore_surface_conditions: false,
      has_global_electric_network: true,
    }

    applySurfaceSettings(settings, surface)

    expect(surface.generate_with_lab_tiles).toBe(false)
    expect(surface.map_gen_settings.seed).toBe(99999)
    expect(surface.ignore_surface_conditions).toBe(false)
    expect(surface.has_global_electric_network).toBe(true)

    const nauvisProps = nauvis.surface_properties!
    for (const [propertyName, expectedValue] of pairs(nauvisProps)) {
      expect(surface.get_property(propertyName)).toBe(expectedValue)
    }
  })

  test("readSurfaceSettings() reads settings from surface without planet", () => {
    surface.generate_with_lab_tiles = false
    const mapGenSettings: Mutable<MapGenSettings> = asMutable(deepCopy(game.default_map_gen_settings))
    mapGenSettings.seed = 12345
    surface.map_gen_settings = mapGenSettings

    const settings = readSurfaceSettings(surface)

    expect(settings.generate_with_lab_tiles).toBe(false)
    expect(settings.map_gen_settings!.seed).toBe(12345)
    expect(settings.planet).toBeNil()
  })

  test("readSurfaceSettings() returns nil map_gen_settings for lab tiles", () => {
    surface.generate_with_lab_tiles = true

    const settings = readSurfaceSettings(surface)

    expect(settings.map_gen_settings).toBeNil()
  })
})

// NOTE: do NOT call setupTestSurfaces here, or clear() any shared/pooled surface in a hook around
// these tests. syncMapGenSettings regenerates real terrain; clearing a pooled/reused surface that
// carries that generation state hits an unbounded loop in Factorio's map generation and spins the
// game forever (engine bug in applyRequestsAsLabTiles). Each test owns its project and cleans up with
// project.delete() only.
describe("syncMapGenSettings()", () => {
  let project: Project
  after_each(() => {
    project.delete()
  })

  function realMapGenSettings(seed: number): Mutable<MapGenSettings> {
    const settings = asMutable(deepCopy(game.default_map_gen_settings))
    settings.seed = seed
    return settings
  }

  test("reads map gen settings from a stage and applies to all stages", () => {
    project = createProject("test", 3)
    const stage1Surface = project.getStage(1)!.getSurface()
    stage1Surface.generate_with_lab_tiles = false
    stage1Surface.map_gen_settings = realMapGenSettings(54321)

    syncMapGenSettings(project.getStage(1)!)

    const projectSettings = project.settings.surfaceSettings as NormalSurfaceSettings
    expect(projectSettings).toMatchTable({
      type: "normal",
      generate_with_lab_tiles: false,
      map_gen_settings: { seed: 54321 },
    })

    for (const stage of project.getAllStages()) {
      expect(stage.getSurface()).toMatchTable({
        generate_with_lab_tiles: false,
        map_gen_settings: { seed: 54321 },
      })
    }
  })

  test("syncs has_global_electric_network across all stages", () => {
    project = createProject("test", 3)
    const stage1Surface = project.getStage(1)!.getSurface()
    stage1Surface.generate_with_lab_tiles = false
    stage1Surface.map_gen_settings = realMapGenSettings(100)
    stage1Surface.create_global_electric_network()

    syncMapGenSettings(project.getStage(1)!)

    const projectSettings = project.settings.surfaceSettings as NormalSurfaceSettings
    expect(projectSettings.has_global_electric_network).toBe(true)

    for (const stage of project.getAllStages()) {
      expect(stage.getSurface().has_global_electric_network).toBe(true)
    }
  })
})
