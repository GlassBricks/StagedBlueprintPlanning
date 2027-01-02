// Copyright (c) 2025 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaSurface, MapGenSettings } from "factorio:runtime"
import expect from "tstl-expect"
import { asMutable, deepCopy, Mutable } from "../../../lib"
import { applySurfaceSettings, readSurfaceSettings, type SurfaceSettings } from "../../../project/world/surfaces"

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
