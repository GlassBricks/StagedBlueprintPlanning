// Copyright (c) 2024 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import expect from "tstl-expect"
import { _assertCorrect, MutableProjectContent, newProjectContent } from "../../entity/ProjectContent"
import { newProjectEntity, ProjectEntity } from "../../entity/ProjectEntity"
import { ProjectWireConnection, wireConnectionEquals } from "../../entity/wire-connection"
import { first } from "../../lib"

let content: MutableProjectContent
before_each(() => {
  content = newProjectContent()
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
    content.addEntity(entity1)
    content.addEntity(entity2)
  })
  describe("circuit connections", () => {
    function createwireConnection(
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
      const connection = createwireConnection(entity1, entity2)
      content.addWireConnection(connection)
      expect(entity1.wireConnections!.get(entity2)).toEqual(newLuaSet(connection))
      expect(entity2.wireConnections!.get(entity1)).toEqual(newLuaSet(connection))
      const connection2 = createwireConnection(entity1, entity2, defines.wire_type.green)
      content.addWireConnection(connection2)
      expect(entity1.wireConnections!.get(entity2)).toEqual(newLuaSet(connection, connection2))
      expect(entity2.wireConnections!.get(entity1)).toEqual(newLuaSet(connection, connection2))
    })

    test("does not add if identical connection is already present", () => {
      const connection = createwireConnection(entity1, entity2)
      const connection2 = createwireConnection(entity2, entity1)
      content.addWireConnection(connection)
      content.addWireConnection(connection2)
      expect(entity1.wireConnections!.get(entity2)).toEqual(newLuaSet(connection))
      expect(entity2.wireConnections!.get(entity1)).toEqual(newLuaSet(connection))
    })

    test("removewireConnection removes connection", () => {
      const connection = createwireConnection(entity1, entity2)
      content.addWireConnection(connection)
      content.removeWireConnection(connection)

      expect(entity1.wireConnections).toBeNil()
      expect(entity2.wireConnections).toBeNil()
    })

    test("deleting entity moves its connections from both ends to the record", () => {
      content.addWireConnection(createwireConnection(entity1, entity2))
      const record = content.deleteEntity(entity1)!
      expect(entity1.wireConnections).toBeNil()
      expect(entity2.wireConnections).toBeNil()
      const connectorId = defines.wire_connector_id.circuit_red
      expect(record.wires).toEqual([[connectorId, entity2.id, connectorId]])
    })

    test("adding back a deleted entity restores connections", () => {
      const connection = createwireConnection(entity1, entity2)
      content.addWireConnection(connection)
      expect(content.undo(content.deleteEntity(entity1)!)).toBe(true)
      assertOnlyConnection(connection)

      const record1 = content.deleteEntity(entity1)!
      const record2 = content.deleteEntity(entity2)!
      expect(content.undo(record2)).toBe(true)
      expect(content.undo(record1)).toBe(true)
      assertOnlyConnection(connection)
    })

    test("restores each connector on its own end", () => {
      const connection: ProjectWireConnection = {
        fromEntity: entity1,
        toEntity: entity2,
        fromId: defines.wire_connector_id.combinator_output_red,
        toId: defines.wire_connector_id.circuit_red,
      }
      content.addWireConnection(connection)
      content.undo(content.deleteEntity(entity2)!)
      assertOnlyConnection(connection)
    })

    test("restores a connection between two connectors of one entity", () => {
      const connection: ProjectWireConnection = {
        fromEntity: entity1,
        toEntity: entity1,
        fromId: defines.wire_connector_id.combinator_input_red,
        toId: defines.wire_connector_id.combinator_output_red,
      }
      content.addWireConnection(connection)
      const record = content.deleteEntity(entity1)!
      expect(entity1.wireConnections).toBeNil()
      expect(record.wires).toHaveLength(1)

      content.undo(record)
      assertOnlyConnection(connection)
    })

    test("won't restore connection to deleted entity", () => {
      const connection = createwireConnection(entity1, entity2)
      content.addWireConnection(connection)
      const record = content.deleteEntity(entity1)!
      content.deleteEntity(entity2)
      expect(content.undo(record)).toBe(true)
      expect(content.hasEntity(entity1)).toBe(true)
      expect(entity1.wireConnections).toEqual(nil)
      expect(entity2.wireConnections).toEqual(nil)
    })
  })
})
