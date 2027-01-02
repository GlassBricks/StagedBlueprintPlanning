// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { shallowCopy } from "../../../lib"
import { Pos } from "../../../lib/geometry"
import { newProjectEntity, ProjectEntity } from "../../../project/content/ProjectEntity"
import {
  getDirectionalInfo,
  ProjectWireConnection,
  wireConnectionEquals,
  wireConnectionMatches,
} from "../../../project/content/wire-connection"

let entityA: ProjectEntity
let entityB: ProjectEntity
before_each(() => {
  entityA = newProjectEntity({ name: "a" }, Pos(0, 0), 0, 1)
  entityB = newProjectEntity({ name: "b" }, Pos(1, 0), 0, 1)
})

test("wireConnectionEquals()", () => {
  const connection: ProjectWireConnection = {
    fromEntity: entityA,
    fromId: defines.wire_connector_id.circuit_red,
    toEntity: entityB,
    toId: defines.wire_connector_id.circuit_green,
  }
  const identical = shallowCopy(connection)
  const reversed: ProjectWireConnection = {
    toEntity: entityA,
    toId: defines.wire_connector_id.circuit_red,
    fromEntity: entityB,
    fromId: defines.wire_connector_id.circuit_green,
  }
  expect(wireConnectionEquals(connection, identical)).toBe(true)
  expect(wireConnectionEquals(connection, reversed)).toBe(true)

  const different: ProjectWireConnection = {
    toEntity: entityA,
    toId: defines.wire_connector_id.combinator_input_red,
    fromEntity: entityA,
    fromId: defines.wire_connector_id.circuit_red,
  }
  expect(wireConnectionEquals(connection, different)).toBe(false)
  expect(wireConnectionEquals(reversed, different)).toBe(false)
})

test("getDirectionalInfo()", () => {
  const connection: ProjectWireConnection = {
    fromEntity: entityA,
    fromId: defines.wire_connector_id.circuit_red,
    toEntity: entityB,
    toId: defines.wire_connector_id.combinator_output_red,
  }
  expect(getDirectionalInfo(connection, entityA)).toEqual([
    entityB,
    defines.wire_connector_id.circuit_red,
    defines.wire_connector_id.combinator_output_red,
  ])
  expect(getDirectionalInfo(connection, entityB)).toEqual([
    entityA,
    defines.wire_connector_id.combinator_output_red,
    defines.wire_connector_id.circuit_red,
  ])
})

test("wireConnectionMatches()", () => {
  const connection: ProjectWireConnection = {
    fromEntity: entityA,
    fromId: 0,
    toEntity: entityB,
    toId: 1,
  }
  expect(wireConnectionMatches(connection, entityA, 1, 0)).toBe(true)
  expect(wireConnectionMatches(connection, entityB, 0, 1)).toBe(true)
  expect(wireConnectionMatches(connection, entityB, 1, 0)).toBe(false)
  expect(wireConnectionMatches(connection, entityA, 0, 1)).toBe(false)
})
