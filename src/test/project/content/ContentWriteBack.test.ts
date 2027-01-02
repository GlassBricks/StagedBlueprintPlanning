// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { ContentMutator } from "../../../project/content/ContentMutator"
import { ContentWriteBack } from "../../../project/content/ContentWriteBack"
import { InternalProjectContent, newProjectContent } from "../../../project/content/ProjectContent"
import { newProjectEntity, ProjectEntity } from "../../../project/content/ProjectEntity"
import { ProjectWireConnection } from "../../../project/content/wire-connection"

let content: InternalProjectContent
let writeBack: ContentWriteBack
before_each(() => {
  content = newProjectContent()
  writeBack = new ContentWriteBack(content)
})

function makePole(x: number): ProjectEntity {
  return newProjectEntity({ name: "medium-electric-pole" }, { x, y: 0 }, 0, 1)
}

test("adoptWires() adds only new wires between entities in the content", () => {
  const [left, right, notInContent] = [makePole(0), makePole(1), makePole(2)]
  const mutator = new ContentMutator(content, nil)
  mutator.addEntity(left)
  mutator.addEntity(right)
  const id = defines.wire_connector_id.pole_copper
  const wire: ProjectWireConnection = { fromEntity: left, toEntity: right, fromId: id, toId: id }

  writeBack.adoptWires([wire, { ...wire }, { ...wire, toEntity: notInContent }])

  expect(Object.keys(left.wireConnections!.get(right)!)).toEqual([wire])
  expect(right.wireConnections!.get(left)).toEqual(left.wireConnections!.get(right))
  expect(left.wireConnections!.has(notInContent)).toBe(false)
  expect(notInContent.wireConnections).toBeNil()
})

test("adoptTile() sets the tile from that stage", () => {
  content.setTileAtStage({ x: 1, y: 2 }, 1, "water")
  writeBack.adoptTile({ x: 1, y: 2 }, 3, "concrete")
  const tile = content.tiles.get(1, 2)!
  expect([1, 2, 3, 4].map((stage) => tile.getTileAtStage(stage))).toEqual(["water", "water", "concrete", "concrete"])
})
