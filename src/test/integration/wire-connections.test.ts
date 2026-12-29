// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BlueprintEntity, InserterBlueprintEntity, LuaEntity, SurfaceCreateEntity } from "factorio:runtime"
import expect from "tstl-expect"
import { StageNumber } from "../../entity/ProjectEntity"
import { saveEntity } from "../../entity/save-load"
import { ProjectWireConnection, wireConnectionEquals } from "../../entity/wire-connection"
import { Mutable } from "../../lib"
import { Pos } from "../../lib/geometry"
import { debugPrint } from "../../lib/test/misc"
import { checkForCircuitWireUpdates } from "../../project/event-handlers"
import { setupEntityIntegrationTest } from "./integration-test-util"

const ctx = setupEntityIntegrationTest()
const pos = Pos(10.5, 10.5)

describe("poles and wire connections", () => {
  function setupPole(stage: StageNumber, args: Partial<SurfaceCreateEntity> = {}) {
    return ctx.buildEntity(stage, { name: "medium-electric-pole", position: pos.minus(Pos(0, 1)), ...args })
  }
  function setupPole2(stage: StageNumber) {
    return setupPole(stage, {
      position: pos.minus(Pos(0, 2)),
    })
  }

  test("saves initial cable connections", () => {
    const pole1 = setupPole(3)
    const pole2 = setupPole2(3)
    expect(pole1.wireConnections?.get(pole2)).toBeAny()
    expect(pole2.wireConnections?.get(pole1)).toBeAny()
    ctx.assertEntityCorrect(pole1, false)
    ctx.assertEntityCorrect(pole2, false)
  })

  test("saves initial cable connections to a pole in higher stage", () => {
    const pole1 = setupPole(4)
    const pole2 = setupPole2(3)
    expect(pole1.wireConnections?.get(pole2)).toBeAny()
    expect(pole2.wireConnections?.get(pole1)).toBeAny()
    ctx.assertEntityCorrect(pole1, false)
    ctx.assertEntityCorrect(pole2, false)
  })

  test("saves initial cable connections to poles in the same and in a higher stage", () => {
    const sameStage = setupPole(3, { position: pos.minus(Pos(0, 7)) })
    const higherStage = setupPole(4, { position: pos.plus(Pos(0, 7)) })
    const pole = setupPole(3, { position: pos })
    expect(pole.wireConnections?.get(sameStage)).toBeAny()
    expect(pole.wireConnections?.get(higherStage)).toBeAny()
    for (const each of [sameStage, higherStage, pole]) ctx.assertEntityCorrect(each, false)
  })

  function disconnectPole(pole1: LuaEntity, pole2: LuaEntity) {
    pole1
      .get_wire_connector(defines.wire_connector_id.pole_copper, false)!
      .disconnect_from(pole2.get_wire_connector(defines.wire_connector_id.pole_copper, false)!)
  }
  function connectPole(pole1: LuaEntity, pole2: LuaEntity) {
    pole1
      .get_wire_connector(defines.wire_connector_id.pole_copper, true)
      .connect_to(pole2.get_wire_connector(defines.wire_connector_id.pole_copper, true))
  }

  test("disconnect and connect cables", () => {
    const pole1 = setupPole(3)
    const pole2 = setupPole2(3)
    disconnectPole(ctx.wp.getWorldEntity(pole1, 3)!, ctx.wp.getWorldEntity(pole2, 3)!)
    checkForCircuitWireUpdates(ctx.wp.getWorldEntity(pole1, 3)!, nil)

    expect(pole1.wireConnections?.get(pole2)).toBeNil()
    expect(pole2.wireConnections?.get(pole1)).toBeNil()
    ctx.assertEntityCorrect(pole1, false)
    ctx.assertEntityCorrect(pole2, false)

    connectPole(ctx.wp.getWorldEntity(pole1, 3)!, ctx.wp.getWorldEntity(pole2, 3)!)
    checkForCircuitWireUpdates(ctx.wp.getWorldEntity(pole1, 3)!, nil)

    expect(pole1.wireConnections?.get(pole2)).toBeAny()
    expect(pole2.wireConnections?.get(pole1)).toBeAny()
    ctx.assertEntityCorrect(pole1, false)
    ctx.assertEntityCorrect(pole2, false)
  })

  test("connect and disconnect circuit wires", () => {
    const inserter = ctx.buildEntity(3)
    const pole = setupPole(3)
    const poleConnector = ctx.wp
      .getWorldEntity(pole, 3)!
      .get_wire_connector(defines.wire_connector_id.circuit_red, true)
    const inserterConnector = ctx.wp
      .getWorldEntity(inserter, 3)!
      .get_wire_connector(defines.wire_connector_id.circuit_red, true)
    poleConnector.connect_to(inserterConnector)
    checkForCircuitWireUpdates(ctx.wp.getWorldEntity(pole, 3)!, nil)

    const expectedConnection = next(inserter.wireConnections!.get(pole)!)[0] as ProjectWireConnection
    expect(expectedConnection).toBeAny()
    expect(
      wireConnectionEquals(
        {
          fromEntity: pole,
          toEntity: inserter,
          fromId: defines.wire_connector_id.circuit_red,
          toId: defines.wire_connector_id.circuit_red,
        },
        expectedConnection,
      ),
    ).toBe(true)

    const worldEntity = ctx.wp.getWorldEntity(inserter, 3)!
    const inserterValue = saveEntity(worldEntity)[0]! as Mutable<InserterBlueprintEntity>
    if (inserterValue.control_behavior) {
      inserter._asMut()._applyDiffAtStage(3, {
        control_behavior: inserterValue.control_behavior,
      })
    } else {
      debugPrint("Workaround no longer needed")
    }

    ctx.assertEntityCorrect(inserter, false)
    ctx.assertEntityCorrect(pole, false)
  })
})

describe("circuit connections", () => {
  test.each([1, 2])("paste a chain of circuit wires over existing power poles, stage %s", (stage) => {
    const pole1 = ctx.buildEntity(stage, { name: "small-electric-pole", position: pos })
    const pole2 = ctx.buildEntity(stage, { name: "small-electric-pole", position: pos.plus(Pos(4, 0)) })
    const pole3 = ctx.buildEntity(stage, { name: "small-electric-pole", position: pos.plus(Pos(8, 0)) })

    const bpEntities: BlueprintEntity[] = [
      {
        entity_number: 1,
        name: "small-electric-pole",
        position: pos,
        wires: [[1, defines.wire_connector_id.circuit_red, 2, defines.wire_connector_id.circuit_red]],
      },
      {
        entity_number: 2,
        name: "small-electric-pole",
        position: pos.plus(Pos(4, 0)),
        wires: [
          [1, defines.wire_connector_id.circuit_red, 1, defines.wire_connector_id.circuit_red],
          [1, defines.wire_connector_id.circuit_red, 3, defines.wire_connector_id.circuit_red],
        ],
      },
      {
        entity_number: 3,
        name: "small-electric-pole",
        position: pos.plus(Pos(8, 0)),
        wires: [[1, defines.wire_connector_id.circuit_red, 2, defines.wire_connector_id.circuit_red]],
      },
    ]
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities(bpEntities)

    ctx.player.teleport([0, 0], ctx.surfaces[stage - 1])
    ctx.player.build_from_cursor({ position: pos.plus(Pos(4, 0)) })

    const connection1 = pole1.wireConnections?.get(pole2)
    expect(connection1).not.toBeNil()
    const connection21 = pole2.wireConnections?.get(pole1)
    expect(connection21).not.toBeNil()
    const connection23 = pole2.wireConnections?.get(pole3)
    expect(connection23).not.toBeNil()
    const connection3 = pole3.wireConnections?.get(pole2)
    expect(connection3).not.toBeNil()

    ctx.assertEntityCorrect(pole1, false)
    ctx.assertEntityCorrect(pole2, false)
    ctx.assertEntityCorrect(pole3, false)
  })

  test("paste changed settings and a wire over existing entities", () => {
    const name = "iron-chest"
    const { circuit_red } = defines.wire_connector_id
    const pos2 = pos.plus(Pos(3, 0))
    const entity1 = ctx.buildEntity(2, { name, position: pos })
    const entity2 = ctx.buildEntity(2, { name, position: pos2 })

    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    const settings = { name, bar: 5 }
    stack.set_blueprint_entities([
      { ...settings, entity_number: 1, position: pos, wires: [[1, circuit_red, 2, circuit_red]] },
      { ...settings, entity_number: 2, position: pos2, wires: [[2, circuit_red, 1, circuit_red]] },
    ])
    ctx.player.teleport([0, 0], ctx.surfaces[2])
    ctx.player.build_from_cursor({ position: pos.plus(Pos(1.5, 0)) })

    for (const entity of [entity1, entity2]) expect(entity.getStageDiff(3)).toMatchTable({ bar: 5 })
    expect(entity1.wireConnections?.get(entity2)).toBeAny()
    for (const stage of $range(2, 6)) {
      const connector = ctx.wp.getWorldEntity(entity1, stage)!.get_wire_connector(circuit_red, false)
      expect(connector?.connections.map((connection) => connection.target.owner)).toEqual([
        ctx.wp.getWorldEntity(entity2, stage),
      ])
    }
  })

  test("paste new poles with wires creates wire connections", () => {
    const bpEntities: BlueprintEntity[] = [
      {
        entity_number: 1,
        name: "small-electric-pole",
        position: pos,
        wires: [[1, defines.wire_connector_id.circuit_red, 2, defines.wire_connector_id.circuit_red]],
      },
      {
        entity_number: 2,
        name: "small-electric-pole",
        position: pos.plus(Pos(4, 0)),
        wires: [[2, defines.wire_connector_id.circuit_red, 1, defines.wire_connector_id.circuit_red]],
      },
    ]
    const stack = ctx.player.cursor_stack!
    stack.set_stack("blueprint")
    stack.set_blueprint_entities(bpEntities)

    ctx.player.teleport([0, 0], ctx.surfaces[0])
    ctx.player.build_from_cursor({ position: pos.plus(Pos(2, 0)) })

    const lua1 = ctx.surfaces[0].find_entity("small-electric-pole", pos)!
    const lua2 = ctx.surfaces[0].find_entity("small-electric-pole", pos.plus(Pos(4, 0)))!
    expect(lua1).not.toBeNil()
    expect(lua2).not.toBeNil()
    const proj1 = ctx.project.content.findCompatibleWithLuaEntity(lua1, nil, 1)!
    const proj2 = ctx.project.content.findCompatibleWithLuaEntity(lua2, nil, 1)!
    expect(proj1).not.toBeNil()
    expect(proj2).not.toBeNil()
    expect(proj1.wireConnections?.get(proj2)).not.toBeNil()
    expect(proj2.wireConnections?.get(proj1)).not.toBeNil()
  })
})
