// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaSurface } from "factorio:runtime"
import expect from "tstl-expect"
import { assert } from "../../../lib"
import { newProjectEntity } from "../../../project/content/ProjectEntity"
import { _deleteAllProjects, createProject, Project } from "../../../project/Project"
import { checkUndergroundPairFlippable } from "../../../project/world/underground-flip"

describe.each([false, true])("checkUndergroundPairFlippable, flipped: %s", (flipped) => {
  const type = flipped ? "output" : "input"
  const otherType = flipped ? "input" : "output"
  let surface: LuaSurface
  let project: Project
  before_each(() => {
    project = createProject("Test", 2)
    surface = project.surfaces.getSurface(1)!
  })
  after_each(() => {
    _deleteAllProjects()
  })

  const pos = { x: 12.5, y: 12.5 }
  test("returns true if entity not in project", () => {
    const entity = surface.create_entity({
      name: "underground-belt",
      position: pos,
      force: "player",
      direction: defines.direction.south,
      type,
    })
    assert(entity)
    expect(checkUndergroundPairFlippable(project.content, entity, 1)).toEqual([nil, true])
  })
  test("returns false if entity in correct direction", () => {
    const entity = surface.create_entity({
      name: "underground-belt",
      position: pos,
      force: "player",
      direction: defines.direction.south,
      type,
    })
    assert(entity)
    const projectEntity = newProjectEntity(
      {
        name: "underground-belt",
        type,
      },
      pos,
      defines.direction.south,
      1,
    )
    project.getActions().mutator.addEntity(projectEntity)

    expect(checkUndergroundPairFlippable(project.content, entity, 1)).toEqual([projectEntity, false])
  })
  test("returns true if entity in wrong direction", () => {
    const entity = surface.create_entity({
      name: "underground-belt",
      position: pos,
      force: "player",
      direction: defines.direction.north,
      type: otherType,
    })
    assert(entity)
    const projectEntity = newProjectEntity(
      {
        name: "underground-belt",
        type,
      },
      pos,
      defines.direction.south,
      1,
    )
    project.getActions().mutator.addEntity(projectEntity)

    expect(checkUndergroundPairFlippable(project.content, entity, 1)).toEqual([projectEntity, true])
  })
})
