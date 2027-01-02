// Copyright (c) 2024 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import {
  MapPosition,
  OnPlayerBuiltTileEvent,
  OnPlayerMinedTileEvent,
  OnRobotBuiltTileEvent,
  OnRobotMinedTileEvent,
  OnSpacePlatformBuiltTileEvent,
  OnSpacePlatformMinedTileEvent,
  SurfaceIndex,
} from "factorio:runtime"
import { ProtectedEvents } from "../../lib"
import { getStageAtSurface } from "../project-refs"

const Events = ProtectedEvents

function onTileBuilt(e: OnPlayerBuiltTileEvent | OnRobotBuiltTileEvent | OnSpacePlatformBuiltTileEvent): void {
  const stage = getStageAtSurface(e.surface_index)
  if (!stage || !stage.project.settings.stagedTilesEnabled.get()) return
  const { name } = e.tile
  const tiles = e.tiles.map(({ position }) => ({ position, name }))
  stage.project.getTileActions().onTilesBuilt(tiles, stage.stageNumber)
}
Events.on_player_built_tile(onTileBuilt)
Events.on_robot_built_tile(onTileBuilt)
Events.script_raised_set_tiles((e) => {
  if (e.mod_name == script.mod_name) return
  const stage = getStageAtSurface(e.surface_index)
  if (!stage || !stage.project.settings.stagedTilesEnabled.get()) return
  stage.project.getTileActions().onTilesBuilt(e.tiles, stage.stageNumber)
})
Events.on_space_platform_built_tile(onTileBuilt)

export function handleTileMined(
  surface_index: SurfaceIndex,
  tiles: readonly { readonly position: MapPosition }[],
): boolean {
  const stage = getStageAtSurface(surface_index)
  if (!stage || !stage.project.settings.stagedTilesEnabled.get()) return false
  stage.project.getTileActions().onTilesMined(tiles, stage.stageNumber)
  return true
}

function onTileMined(e: OnPlayerMinedTileEvent | OnRobotMinedTileEvent | OnSpacePlatformMinedTileEvent): void {
  handleTileMined(e.surface_index, e.tiles)
}
Events.on_player_mined_tile(onTileMined)
Events.on_robot_mined_tile(onTileMined)
Events.on_space_platform_mined_tile(onTileMined)
