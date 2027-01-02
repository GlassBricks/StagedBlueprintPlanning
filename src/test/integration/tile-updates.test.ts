// Copyright (c) 2024 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaPlayer } from "factorio:runtime"
import expect from "tstl-expect"
import { Pos, Position } from "../../lib/geometry"
import { getPlayer } from "../../lib/test/misc"
import { StageNumber } from "../../project/content/ProjectEntity"
import { createProject, Project } from "../../project/Project"

describe("tile updates", () => {
  let project: Project
  let player: LuaPlayer
  before_each(() => {
    project = createProject("Test", 6)
    project.settings.stagedTilesEnabled.set(true)
    player = getPlayer()
  })

  after_each(() => {
    project?.delete()
  })

  function placeTile(stage: StageNumber, name: string, position: Position): void {
    project.surfaces.getSurface(stage)!.set_tiles([{ name, position }], nil, nil, nil, true)
  }
  function mineTile(stage: StageNumber, position: Position): void {
    const surface = project.surfaces.getSurface(stage)!
    player.teleport(position, surface)
    player.mine_tile(surface.get_tile(position.x, position.y))
  }

  test("placing tile, modifying at later stage, then mining at that stage", () => {
    const pos = Pos(5, 5)

    placeTile(2, "concrete", pos)

    const tile = project.content.tiles.get(5, 5)!
    expect(tile.getTileAtStage(2)).toBe("concrete")
    expect(tile.getTileAtStage(3)).toBe("concrete")

    placeTile(4, "stone-path", pos)

    expect(tile.getTileAtStage(2)).toBe("concrete")
    expect(tile.getTileAtStage(4)).toBe("stone-path")

    mineTile(4, pos)

    expect(tile.getTileAtStage(2)).toBe("concrete")
    expect(tile.getTileAtStage(4)).toBeNil()
    const worldTile = project.surfaces.getSurface(4)!.get_tile(5, 5)
    expect(worldTile.name).not.toBe("stone-path")
    expect(worldTile.name).not.toBe("concrete")
  })

  test("mining at first stage with later values sets nil", () => {
    const pos = Pos(10, 10)

    placeTile(1, "concrete", pos)

    placeTile(3, "stone-path", pos)

    const tile = project.content.tiles.get(10, 10)!

    mineTile(1, pos)

    expect(tile.getTileAtStage(1)).toBeNil()
    expect(tile.getTileAtStage(2)).toBeNil()
    expect(tile.getTileAtStage(3)).toBe("stone-path")
    expect(project.content.tiles.get(10, 10)).toBe(tile)
  })

  test("mining all entries deletes tile", () => {
    const pos = Pos(15, 15)

    placeTile(2, "concrete", pos)

    mineTile(2, pos)

    expect(project.content.tiles.get(15, 15)).toBeNil()
  })

  test("building over nil entry sets tile", () => {
    const pos = Pos(20, 20)

    placeTile(2, "concrete", pos)

    mineTile(2, pos)

    placeTile(3, "stone-path", pos)

    const tile = project.content.tiles.get(20, 20)!
    expect(tile.getTileAtStage(2)).toBeNil()
    expect(tile.getTileAtStage(3)).toBe("stone-path")
  })
})
