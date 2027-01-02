// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, LuaSurface } from "factorio:runtime"
import expect from "tstl-expect"
import { shallowCompare } from "../../../lib"
import { saveWireConnections } from "../../../project/actions/save-wires"
import { ContentMutator } from "../../../project/content/ContentMutator"
import { InternalProjectContent, newProjectContent } from "../../../project/content/ProjectContent"
import { newProjectEntity, ProjectEntity, StageNumber } from "../../../project/content/ProjectEntity"
import { ProjectWireConnection, wireConnectionEquals } from "../../../project/content/wire-connection"
import { WorldEntityLookup } from "../../../project/content/WorldEntityLookup"
import { updateWireConnectionsAtStage } from "../../../project/world/wires"

let content: InternalProjectContent
let mutator: ContentMutator
let surface: LuaSurface
let worldEntities: LuaMap<ProjectEntity, LuaMap<StageNumber, LuaEntity>>

function setWorldEntity(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity | nil): void {
  if (luaEntity == nil) {
    worldEntities.get(entity)?.delete(stage)
    return
  }
  let byStage = worldEntities.get(entity)
  if (!byStage) {
    byStage = new LuaMap()
    worldEntities.set(entity, byStage)
  }
  byStage.set(stage, luaEntity)
}

const mockWorldEntityLookup: WorldEntityLookup = {
  getWorldEntity: (entity, stage) => worldEntities.get(entity)?.get(stage) ?? nil,
  getWorldOrPreviewEntity: (entity, stage) => worldEntities.get(entity)?.get(stage) ?? nil,
  hasErrorAt: () => false,
}

function updateWires(entity: ProjectEntity): void {
  updateWireConnectionsAtStage(content, entity, 1, mockWorldEntityLookup)
}

before_each(() => {
  content = newProjectContent()
  mutator = new ContentMutator(content)
  surface = game.surfaces[1]
  surface.find_entities().forEach((e) => e.destroy())
  worldEntities = new LuaMap()
})

describe("circuit wires", () => {
  let luaEntity1: LuaEntity
  let luaEntity2: LuaEntity
  let entity1: ProjectEntity
  let entity2: ProjectEntity
  before_each(() => {
    luaEntity1 = surface.create_entity({ name: "arithmetic-combinator", position: { x: 5.5, y: 6 } })!
    luaEntity2 = surface.create_entity({ name: "arithmetic-combinator", position: { x: 7.5, y: 6 } })!
    entity1 = newProjectEntity({ name: "arithmetic-combinator" }, { x: 5.5, y: 6 }, 0, 1)
    entity2 = newProjectEntity({ name: "arithmetic-combinator" }, { x: 7.5, y: 6 }, 0, 1)
    setWorldEntity(entity1, 1, luaEntity1)
    setWorldEntity(entity2, 1, luaEntity2)
    mutator.addEntity(entity1)
    mutator.addEntity(entity2)
  })

  function addWire1(): void {
    luaEntity1
      .get_wire_connector(defines.wire_connector_id.combinator_input_red, true)
      .connect_to(luaEntity2.get_wire_connector(defines.wire_connector_id.combinator_output_red, true))
  }
  function getExpectedWire1(): ProjectWireConnection {
    return {
      fromEntity: entity1,
      toEntity: entity2,
      fromId: defines.wire_connector_id.combinator_input_red,
      toId: defines.wire_connector_id.combinator_output_red,
    }
  }
  function addWire2(): void {
    luaEntity2
      .get_wire_connector(defines.wire_connector_id.combinator_input_green, true)
      .connect_to(luaEntity1.get_wire_connector(defines.wire_connector_id.combinator_output_green, true))
  }
  function getExpectedWire2(): ProjectWireConnection {
    return {
      fromEntity: entity1,
      toEntity: entity2,
      fromId: defines.wire_connector_id.combinator_output_green,
      toId: defines.wire_connector_id.combinator_input_green,
    }
  }
  function addWire3(): void {
    // same as wire 1, but green
    luaEntity1
      .get_wire_connector(defines.wire_connector_id.combinator_input_green, true)
      .connect_to(luaEntity2.get_wire_connector(defines.wire_connector_id.combinator_output_green, true))
  }
  function getExpectedWire3(): ProjectWireConnection {
    return {
      fromEntity: entity1,
      toEntity: entity2,
      fromId: defines.wire_connector_id.combinator_input_green,
      toId: defines.wire_connector_id.combinator_output_green,
    }
  }

  describe("updating circuit connections", () => {
    test("removes wires", () => {
      addWire1()
      addWire2()
      updateWires(entity1)
      for (const [, connector] of pairs(luaEntity1.get_wire_connectors(false))) {
        expect(connector.connection_count).toBe(0)
      }
    })
    function assertWire1Matches(): void {
      expect(
        luaEntity1.get_wire_connector(defines.wire_connector_id.combinator_input_red, true).connections[0].target,
      ).toEqual(luaEntity2.get_wire_connector(defines.wire_connector_id.combinator_output_red, true))
    }
    test("adds wires", () => {
      mutator.addWireConnection(getExpectedWire1())
      updateWires(entity1)
      assertWire1Matches()
    })
    test("updates wires", () => {
      addWire1()
      addWire2()
      mutator.addWireConnection(getExpectedWire1())
      updateWires(entity1)
      assertWire1Matches()
    })
    test("keeps wires to entities not in the project", () => {
      addWire1()
      mutator.deleteEntity(entity2)
      updateWires(entity1)
      assertWire1Matches()
    })

    test("updates wire connected to itself", () => {
      const wire = {
        fromEntity: entity1,
        toEntity: entity1,
        fromId: defines.wire_connector_id.combinator_input_red,
        toId: defines.wire_connector_id.combinator_output_red,
      }
      mutator.addWireConnection(wire)
      updateWires(entity1)

      expect(
        luaEntity1.get_wire_connector(defines.wire_connector_id.combinator_input_red, true).connections[0].target,
      ).toEqual(luaEntity1.get_wire_connector(defines.wire_connector_id.combinator_output_red, true))
    })
  })

  describe("saving wire connections", () => {
    test.each<{ label: string; existing: number[]; world: number[] }>([
      { label: "no change", existing: [1, 2], world: [1, 2] },
      { label: "add", existing: [1], world: [1, 2] },
      { label: "add 2", existing: [], world: [1, 2] },
      { label: "remove", existing: [1, 2], world: [1] },
      { label: "add and remove", existing: [1], world: [2] },
      { label: "remove 2", existing: [1, 2], world: [] },
      { label: "add different", existing: [1], world: [1, 3] },
      { label: "mixed", existing: [1, 2], world: [1, 3] },
    ])("$label: $existing -> $world", ({ existing, world }) => {
      const wires = [getExpectedWire1(), getExpectedWire2(), getExpectedWire3()]
      for (const number of existing) mutator.addWireConnection(wires[number - 1])
      for (const number of world) [addWire1, addWire2, addWire3][number - 1]()

      const hasDiff = saveWireConnections(mutator, entity1, 1, mockWorldEntityLookup)
      expect(hasDiff).toBe(!shallowCompare(existing, world))

      const connections = entity1.wireConnections?.get(entity2)
      expect(Object.keys(connections ?? {})).toEqual(world.map((number) => wires[number - 1]))

      expect(entity2.wireConnections?.get(entity1)).toEqual(connections)
    })
  })
})

describe("power switch connections", () => {
  let pole: LuaEntity
  let powerSwitch: LuaEntity
  let poleEntity: ProjectEntity
  let powerSwitchEntity: ProjectEntity
  before_each(() => {
    pole = surface.create_entity({ name: "medium-electric-pole", position: { x: 5.5, y: 5.5 } })!
    powerSwitch = surface.create_entity({ name: "power-switch", position: { x: 6, y: 7 } })!
    poleEntity = newProjectEntity({ name: "medium-electric-pole" }, pole.position, 0, 1)
    powerSwitchEntity = newProjectEntity({ name: "power-switch" }, powerSwitch.position, 0, 1)
    setWorldEntity(poleEntity, 1, pole)
    setWorldEntity(powerSwitchEntity, 1, powerSwitch)
    mutator.addEntity(poleEntity)
    mutator.addEntity(powerSwitchEntity)
  })

  describe.each(["pole", "power switch"])("from %s", (from) => {
    let fromEntity: ProjectEntity
    before_each(() => {
      fromEntity = from == "pole" ? poleEntity : powerSwitchEntity
    })

    test("removes wires", () => {
      pole
        .get_wire_connector(defines.wire_connector_id.pole_copper, true)
        .connect_to(powerSwitch.get_wire_connector(defines.wire_connector_id.power_switch_right_copper, true))
      updateWires(fromEntity)
      for (const [, connector] of pairs(pole.get_wire_connectors(false))) {
        expect(connector.connections).toEqual([])
      }
      for (const [, connector] of pairs(powerSwitch.get_wire_connectors(false))) {
        expect(connector.connections).toEqual([])
      }
    })

    test("adds wires", () => {
      mutator.addWireConnection({
        fromEntity: poleEntity,
        toEntity: powerSwitchEntity,
        fromId: defines.wire_connector_id.pole_copper,
        toId: defines.wire_connector_id.power_switch_right_copper,
      })

      updateWires(fromEntity)
      expect(pole.get_wire_connector(defines.wire_connector_id.pole_copper, true).connections[0].target).toEqual(
        powerSwitch.get_wire_connector(defines.wire_connector_id.power_switch_right_copper, true),
      )
    })

    test("updates wires", () => {
      pole
        .get_wire_connector(defines.wire_connector_id.pole_copper, true)
        .connect_to(powerSwitch.get_wire_connector(defines.wire_connector_id.power_switch_left_copper, true))

      mutator.addWireConnection({
        fromEntity: powerSwitchEntity,
        toEntity: poleEntity,
        fromId: defines.wire_connector_id.power_switch_right_copper,
        toId: defines.wire_connector_id.pole_copper,
      })

      updateWires(fromEntity)
      expect(pole.get_wire_connector(defines.wire_connector_id.pole_copper, true).connections[0].target).toEqual(
        powerSwitch.get_wire_connector(defines.wire_connector_id.power_switch_right_copper, true),
      )
    })
    test("saves a connection", () => {
      pole
        .get_wire_connector(defines.wire_connector_id.pole_copper, true)
        .connect_to(powerSwitch.get_wire_connector(defines.wire_connector_id.power_switch_right_copper, true))

      const hasDiff = saveWireConnections(mutator, fromEntity, 1, mockWorldEntityLookup)
      expect(hasDiff).toBe(true)
      const connections = poleEntity.wireConnections?.get(powerSwitchEntity)
      const savedWires = Object.keys(connections ?? new LuaSet<ProjectWireConnection>())
      expect(savedWires).toHaveLength(1)
      const expectedWire: ProjectWireConnection = {
        fromEntity: poleEntity,
        toEntity: powerSwitchEntity,
        fromId: defines.wire_connector_id.pole_copper,
        toId: defines.wire_connector_id.power_switch_right_copper,
      }
      expect(wireConnectionEquals(savedWires[0], expectedWire)).toBe(true)
      expect(powerSwitchEntity.wireConnections?.get(poleEntity)).toEqual(connections)
    })
  })

  test("removes a wire to another pole, if the expected pole is not in the world", () => {
    const pole2 = surface.create_entity({ name: "medium-electric-pole", position: { x: 5.5, y: 6.5 } })!
    const pole2Entity = newProjectEntity({ name: "medium-electric-pole" }, pole2.position, 0, 1)
    setWorldEntity(pole2Entity, 1, pole2)
    mutator.addEntity(pole2Entity)

    pole2
      .get_wire_connector(defines.wire_connector_id.pole_copper, true)
      .connect_to(powerSwitch.get_wire_connector(defines.wire_connector_id.power_switch_right_copper, true))

    mutator.addWireConnection({
      fromEntity: poleEntity,
      toEntity: powerSwitchEntity,
      fromId: defines.wire_connector_id.pole_copper,
      toId: defines.wire_connector_id.power_switch_right_copper,
    })
    setWorldEntity(poleEntity, 1, nil)
    pole.destroy()

    updateWires(powerSwitchEntity)
    expect(pole2.get_wire_connector(defines.wire_connector_id.pole_copper, true).connections).toEqual([])
  })
})
