// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaSurface } from "factorio:runtime"
import expect from "tstl-expect"
import { Pos } from "../../../lib/geometry"
import { removeOldHighlights } from "../../../project/content/old-stage-properties"
import { InternalProjectEntity, newProjectEntity } from "../../../project/content/ProjectEntity"

let surface: LuaSurface
let entity: InternalProjectEntity
before_each(() => {
  surface = game.surfaces[1]
  surface.find_entities().forEach((e) => e.destroy())
  entity = newProjectEntity({ name: "iron-chest" }, Pos(0.5, 0.5), 0, 1)._asMut()
})

function setStageProperties(properties: object): void {
  ;(entity as { stageProperties?: object }).stageProperties = properties
}

test("destroys and removes highlights, and keeps current properties", () => {
  const chest = surface.create_entity({ name: "iron-chest", position: [0.5, 0.5], force: "player" })!
  const outline = surface.create_entity({ name: "highlight-box", position: [0.5, 0.5], source: chest })!
  const sprite = rendering.draw_sprite({ surface, target: chest, sprite: "item/blueprint" })
  const destroyedSprite = rendering.draw_sprite({ surface, target: chest, sprite: "item/blueprint" })
  destroyedSprite.destroy()
  setStageProperties({
    errorOutline: { 2: outline },
    configChangedLaterHighlight: { 1: sprite, 3: destroyedSprite },
    excludedFromBlueprints: { 2: true },
  })

  removeOldHighlights(entity)
  expect(outline.valid).toBe(false)
  expect(sprite.valid).toBe(false)
  expect(chest.valid).toBe(true)
  expect(entity.stageProperties).toEqual({ excludedFromBlueprints: { 2: true } })
})

test("removes stage properties if nothing else is left", () => {
  setStageProperties({ errorOutline: {} })
  removeOldHighlights(entity)
  expect(entity.stageProperties).toBeNil()
})
