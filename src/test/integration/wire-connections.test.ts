// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BlueprintEntity, InserterBlueprintEntity, LuaEntity, SurfaceCreateEntity } from "factorio:runtime"
import expect from "tstl-expect"
import { saveEntity } from "../../entity/save-load"
import { Mutable } from "../../lib"
import { Pos } from "../../lib/geometry"
import { debugPrint } from "../../lib/test/misc"
import { newProjectEntity, ProjectEntity, StageNumber } from "../../project/content/ProjectEntity"
import { UndoRecord } from "../../project/content/undo-record"
import { ProjectWireConnection, wireConnectionEquals } from "../../project/content/wire-connection"
import { getProjectServices } from "../../project/project-services"
import { undoRecords } from "../../project/undo/undo-records"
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

  test("saves initial cable connections to a pole that is only in stages in between", () => {
    const between = setupPole(3)
    getProjectServices(ctx.project).mutator.setEntityLastStage(between, 4)
    const pole = setupPole2(2)
    expect(pole.wireConnections?.get(between)).toBeAny()
    for (const each of [between, pole]) ctx.assertEntityCorrect(each, false)
  })

  test("adding a pole without the player building it: removes the wires that Factorio connects", () => {
    const pole1 = setupPole(2)
    const pole2 = newProjectEntity({ name: "medium-electric-pole" }, pos.minus(Pos(0, 2)), 0, 2)
    getProjectServices(ctx.project).mutator.addEntity(pole2)
    expect(pole2.wireConnections).toBeNil()
    for (const each of [pole1, pole2]) ctx.assertEntityCorrect(each, false)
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
    ctx.project.getWorldEdits().onWiresPossiblyUpdated(ctx.wp.getWorldEntity(pole1, 3)!, 3, nil)

    expect(pole1.wireConnections?.get(pole2)).toBeNil()
    expect(pole2.wireConnections?.get(pole1)).toBeNil()
    ctx.assertEntityCorrect(pole1, false)
    ctx.assertEntityCorrect(pole2, false)

    connectPole(ctx.wp.getWorldEntity(pole1, 3)!, ctx.wp.getWorldEntity(pole2, 3)!)
    ctx.project.getWorldEdits().onWiresPossiblyUpdated(ctx.wp.getWorldEntity(pole1, 3)!, 3, nil)

    expect(pole1.wireConnections?.get(pole2)).toBeAny()
    expect(pole2.wireConnections?.get(pole1)).toBeAny()
    ctx.assertEntityCorrect(pole1, false)
    ctx.assertEntityCorrect(pole2, false)
  })

  describe("removing poles, after which Factorio connects their neighbours", () => {
    const { circuit_red, pole_copper } = defines.wire_connector_id

    /** Connected only to the next one. */
    function setupPoleRow(numPoles: number, wireId: defines.wire_connector_id = pole_copper): ProjectEntity[] {
      const { mutator } = getProjectServices(ctx.project)
      const poles = [1, 2, 3, 4].slice(0, numPoles).map((i) => setupPole(1, { position: pos.plus(Pos(i * 3, 0)) }))
      for (const [i, pole] of ipairs(poles)) {
        for (const [, connections] of pole.wireConnections ?? new LuaMap()) {
          for (const connection of connections) mutator.removeWireConnection(connection)
        }
        const last: ProjectEntity | nil = poles[i - 2]
        if (last != nil) mutator.addWireConnection({ fromEntity: last, fromId: wireId, toEntity: pole, toId: wireId })
      }
      return poles
    }
    function getNeighbors(pole: ProjectEntity): ProjectEntity[] {
      const neighbors: ProjectEntity[] = []
      for (const [neighbor] of pole.wireConnections ?? new LuaMap()) neighbors.push(neighbor)
      return neighbors
    }
    function assertCorrect(...poles: ProjectEntity[]) {
      for (const pole of poles) ctx.assertEntityCorrect(pole, false)
    }

    test.each([pole_copper, circuit_red])("deleting a pole saves the new wire, id %s", (wireId) => {
      const [a, b, c] = setupPoleRow(3, wireId)
      getProjectServices(ctx.project).mutator.deleteEntity(b)
      expect(getNeighbors(a)).toEqual([c])
      expect(next(a.wireConnections!.get(c)!)[0]).toMatchTable({ fromId: wireId, toId: wireId })
      assertCorrect(a, c)
    })

    test("deleting a pole by hand saves the new wire, and undoing it keeps that wire, as in Factorio", () => {
      const [a, b, c] = setupPoleRow(3)
      const { position } = b
      ctx.player.teleport([0, 0], ctx.surfaces[0])
      ctx.player.mine_entity(ctx.wp.getWorldEntity(b, 1)!, true)
      expect(getNeighbors(a)).toEqual([c])
      assertCorrect(a, c)

      after_ticks(1, () => {
        ctx.player.undo_redo_stack.undo()
        const restored = ctx.project.content.findCompatibleEntity("medium-electric-pole", position, nil, 1)!
        expect(getNeighbors(a)).toEqual([c, restored])
        expect(getNeighbors(c)).toEqual([a, restored])
        assertCorrect(a, restored, c)
      })
    })

    test("deleting several poles in a row together saves one wire past them, and undoing it keeps that wire", () => {
      const [a, b1, b2, c] = setupPoleRow(4)
      const { mutator } = getProjectServices(ctx.project)
      const records = mutator.transaction(() => [mutator.deleteEntity(b1)!, mutator.deleteEntity(b2)!])
      expect(getNeighbors(a)).toEqual([c])
      assertCorrect(a, c)

      undoRecords(ctx.project, records)
      expect(getNeighbors(a)).toEqual([c, b1])
      expect(getNeighbors(c)).toEqual([a, b2])
      assertCorrect(a, b1, b2, c)
    })

    test("saves the new wire if it is only made in later stages", () => {
      const [a, b, c] = setupPoleRow(3)
      getProjectServices(ctx.project).mutator.setEntityFirstStage(c, 4)
      getProjectServices(ctx.project).mutator.deleteEntity(b)
      expect(getNeighbors(a)).toEqual([c])
      assertCorrect(a, c)
    })

    test("discarding the stage of a pole saves the new wire", () => {
      const [a, b, c] = setupPoleRow(3)
      getProjectServices(ctx.project).mutator.setEntityFirstStage(b, 3)
      ctx.project.discardStage(3)
      expect(ctx.project.content.hasEntity(b)).toBe(false)
      expect(getNeighbors(a)).toEqual([c])
      assertCorrect(a, c)
    })

    function changeTogether<T extends AnyNotNil>(...actions: (() => T | nil)[]): T[] {
      return ctx.project.getWorldEdits().transaction(() => actions.map((action) => action()!))
    }
    const moveTo = (pole: ProjectEntity, stage: StageNumber) =>
      getProjectServices(ctx.project).mutator.setEntityFirstStage(pole, stage)[1]
    const setLastStage = (pole: ProjectEntity, stage: StageNumber | nil) =>
      getProjectServices(ctx.project).mutator.setEntityLastStage(pole, stage)[1]

    test.each<[string, (this: void, pole: ProjectEntity) => UndoRecord | nil]>([
      ["moving poles to a later stage", (pole) => moveTo(pole, 3)],
      ["lowering the last stage of poles", (pole) => setLastStage(pole, 2)],
    ])("%s saves the new wire in all stages, and undoing it keeps that wire", (_, action) => {
      const [a, b1, b2, c] = setupPoleRow(4)
      const records = changeTogether(
        () => action(b1),
        () => action(b2),
      )
      expect(getNeighbors(a)).toEqual([b1, c])
      expect(getNeighbors(c)).toEqual([b2, a])
      assertCorrect(a, b1, b2, c)

      undoRecords(ctx.project, records)
      expect(getNeighbors(a)).toEqual([b1, c])
      expect(getNeighbors(c)).toEqual([b2, a])
      assertCorrect(a, b1, b2, c)
    })

    test("undoing a move to an earlier stage saves the new wire", () => {
      const [a, b, c] = setupPoleRow(3)
      const { mutator } = getProjectServices(ctx.project)
      moveTo(b, 3)
      for (const connection of a.wireConnections!.get(c)!) mutator.removeWireConnection(connection)
      undoRecords(ctx.project, [moveTo(b, 1)!])
      expect(b.firstStage).toBe(3)
      expect(getNeighbors(a)).toEqual([b, c])
      assertCorrect(a, b, c)
    })

    test("rebuilding poles does not save the new wire", () => {
      const [a, b1, b2, c] = setupPoleRow(4)
      const worldEdits = ctx.project.getWorldEdits()
      worldEdits.transaction(() => {
        for (const pole of [b1, b2]) worldEdits.rebuildEntity(ctx.wp.getWorldEntity(pole, 2)!, 2)
      })
      expect(getNeighbors(a)).toEqual([b1])
      expect(getNeighbors(c)).toEqual([b2])
      assertCorrect(a, b1, b2, c)
    })

    test("deleting a pole while its neighbour is moved saves the wires of both", () => {
      const [a, deleted, moved, c] = setupPoleRow(4)
      changeTogether<UndoRecord>(
        () => moveTo(moved, 3),
        () => getProjectServices(ctx.project).mutator.deleteEntity(deleted),
      )
      expect(getNeighbors(a)).toHaveLength(2)
      expect(a.wireConnections?.get(moved)).toBeAny()
      expect(a.wireConnections?.get(c)).toBeAny()
      assertCorrect(a, moved, c)
    })

    test("deleting a pole while another one between the same poles is rebuilt: saves no wire", () => {
      const { mutator } = getProjectServices(ctx.project)
      const worldEdits = ctx.project.getWorldEdits()
      const [a, deleted, c, rebuilt] = setupPoleRow(4)
      mutator.addWireConnection({ fromEntity: a, fromId: pole_copper, toEntity: rebuilt, toId: pole_copper })
      worldEdits.transaction(() => {
        worldEdits.rebuildEntity(ctx.wp.getWorldEntity(rebuilt, 2)!, 2)
        mutator.deleteEntity(deleted)
      })
      expect(getNeighbors(a)).toEqual([rebuilt])
      expect(getNeighbors(c)).toEqual([rebuilt])
      assertCorrect(a, rebuilt, c)
    })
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
    ctx.project.getWorldEdits().onWiresPossiblyUpdated(ctx.wp.getWorldEntity(pole, 3)!, 3, nil)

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
