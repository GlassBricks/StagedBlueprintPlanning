// Copyright (c) 2024 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { first } from "../../../lib"
import { ContentMutator } from "../../../project/content/ContentMutator"
import { _assertCorrect, InternalProjectContent, newProjectContent } from "../../../project/content/ProjectContent"
import { newProjectEntity, ProjectEntity } from "../../../project/content/ProjectEntity"
import { ProjectWireConnection, wireConnectionEquals } from "../../../project/content/wire-connection"

let content: InternalProjectContent
let mutator: ContentMutator
before_each(() => {
  content = newProjectContent()
  mutator = new ContentMutator(content, nil)
})
after_each(() => {
  _assertCorrect(content)
})
describe("connections", () => {
  let entity1: ProjectEntity
  let entity2: ProjectEntity
  function makeProjectEntity(n: number): ProjectEntity {
    return newProjectEntity({ name: "foo" }, { x: n, y: 0 }, 0, 1)
  }
  before_each(() => {
    entity1 = makeProjectEntity(1)
    entity2 = makeProjectEntity(2)
    mutator.addEntity(entity1)
    mutator.addEntity(entity2)
  })
  describe("circuit connections", () => {
    function createWireConnection(
      fromEntity: ProjectEntity,
      toEntity: ProjectEntity,
      wireType: defines.wire_type = defines.wire_type.red,
    ): ProjectWireConnection {
      return {
        fromEntity,
        toEntity,
        fromId:
          wireType == defines.wire_type.red
            ? defines.wire_connector_id.circuit_red
            : defines.wire_connector_id.circuit_green,
        toId:
          wireType == defines.wire_type.red
            ? defines.wire_connector_id.circuit_red
            : defines.wire_connector_id.circuit_green,
      }
    }

    function assertOnlyConnection(expected: ProjectWireConnection): void {
      const { fromEntity, toEntity } = expected
      const connections = fromEntity.wireConnections!.get(toEntity)!
      expect(table_size(connections)).toBe(1)
      const connection = first(connections)!
      expect(wireConnectionEquals(connection, expected)).toBe(true)
      expect(toEntity.wireConnections!.get(fromEntity)).toEqual(newLuaSet(connection))
    }

    test("getwireConnections initially empty", () => {
      expect(entity1.wireConnections).toBeNil()
    })

    test("addwireConnection shows up in getwireConnections", () => {
      const connection = createWireConnection(entity1, entity2)
      mutator.addWireConnection(connection)
      expect(entity1.wireConnections!.get(entity2)).toEqual(newLuaSet(connection))
      expect(entity2.wireConnections!.get(entity1)).toEqual(newLuaSet(connection))
      const connection2 = createWireConnection(entity1, entity2, defines.wire_type.green)
      mutator.addWireConnection(connection2)
      expect(entity1.wireConnections!.get(entity2)).toEqual(newLuaSet(connection, connection2))
      expect(entity2.wireConnections!.get(entity1)).toEqual(newLuaSet(connection, connection2))
    })

    test("does not add if identical connection is already present", () => {
      const connection = createWireConnection(entity1, entity2)
      const connection2 = createWireConnection(entity2, entity1)
      mutator.addWireConnection(connection)
      mutator.addWireConnection(connection2)
      expect(entity1.wireConnections!.get(entity2)).toEqual(newLuaSet(connection))
      expect(entity2.wireConnections!.get(entity1)).toEqual(newLuaSet(connection))
    })

    test("removeWireConnection removes connection", () => {
      const connection = createWireConnection(entity1, entity2)
      mutator.addWireConnection(connection)
      mutator.removeWireConnection(connection)

      expect(entity1.wireConnections).toBeNil()
      expect(entity2.wireConnections).toBeNil()
    })

    test("deleting entity moves its connections from both ends to the record", () => {
      mutator.addWireConnection(createWireConnection(entity1, entity2))
      const record = mutator.deleteEntity(entity1)!
      expect(entity1.wireConnections).toBeNil()
      expect(entity2.wireConnections).toBeNil()
      const connectorId = defines.wire_connector_id.circuit_red
      expect(record.wires).toEqual([[connectorId, entity2.id, connectorId]])
    })

    test("adding back a deleted entity restores connections", () => {
      const connection = createWireConnection(entity1, entity2)
      mutator.addWireConnection(connection)
      expect(mutator.undo(mutator.deleteEntity(entity1)!)).toBe(true)
      assertOnlyConnection(connection)

      const record1 = mutator.deleteEntity(entity1)!
      const record2 = mutator.deleteEntity(entity2)!
      expect(mutator.undo(record2)).toBe(true)
      expect(mutator.undo(record1)).toBe(true)
      assertOnlyConnection(connection)
    })

    test("restores each connector on its own end", () => {
      const connection: ProjectWireConnection = {
        fromEntity: entity1,
        toEntity: entity2,
        fromId: defines.wire_connector_id.combinator_output_red,
        toId: defines.wire_connector_id.circuit_red,
      }
      mutator.addWireConnection(connection)
      mutator.undo(mutator.deleteEntity(entity2)!)
      assertOnlyConnection(connection)
    })

    test("restores a connection between two connectors of one entity", () => {
      const connection: ProjectWireConnection = {
        fromEntity: entity1,
        toEntity: entity1,
        fromId: defines.wire_connector_id.combinator_input_red,
        toId: defines.wire_connector_id.combinator_output_red,
      }
      mutator.addWireConnection(connection)
      const record = mutator.deleteEntity(entity1)!
      expect(entity1.wireConnections).toBeNil()
      expect(record.wires).toHaveLength(1)

      mutator.undo(record)
      assertOnlyConnection(connection)
    })

    test("won't restore connection to deleted entity", () => {
      const connection = createWireConnection(entity1, entity2)
      mutator.addWireConnection(connection)
      const record = mutator.deleteEntity(entity1)!
      mutator.deleteEntity(entity2)
      expect(mutator.undo(record)).toBe(true)
      expect(content.hasEntity(entity1)).toBe(true)
      expect(entity1.wireConnections).toEqual(nil)
      expect(entity2.wireConnections).toEqual(nil)
    })
  })
})
