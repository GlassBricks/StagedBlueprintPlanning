// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import {
  BlueprintEntityWrite,
  BlueprintLogisticSectionsWrite,
  LuaInventory,
  LuaItemStack,
  TileWrite,
} from "factorio:runtime"
import expect from "tstl-expect"
import { AssemblingMachineEntity } from "../../entity/Entity"
import { convertBookToProjectDataOnly } from "../../import-export/from-blueprint-book"
import { Pos, Position } from "../../lib/geometry"
import { ProjectEntity, StageNumber } from "../../project/content/ProjectEntity"
import { _deleteAllProjects, Project } from "../../project/Project"
import { getProjectServices } from "../../project/project-services"
import { rebuildStage } from "../../project/stage-operations"
import { SpacePlatformSettings } from "../../project/world/surfaces"
import { simpleInsertPlan } from "../entity/entity-util"
import { assertEntityCorrect } from "../integration/integration-test-util"

const foundation = "space-platform-foundation"
// The game deactivates logistic sections pasted onto a hub, so only inactive sections match the world exactly.
const hub: TestEntity = {
  name: "space-platform-hub",
  position: { x: 0, y: 0 },
  request_missing_construction_materials: true,
  request_filters: { request_from_buffers: true, sections: [{ index: 1, active: false }] },
}

type TestEntity = Pick<BlueprintEntityWrite, "name" | "position" | "quality" | "direction" | "items" | "wires"> & {
  recipe?: string
  type?: "input" | "output"
  request_missing_construction_materials?: boolean
  request_filters?: BlueprintLogisticSectionsWrite
}

interface TestBlueprint {
  entities?: TestEntity[]
  tiles?: TileWrite[]
}

let inventory: LuaInventory
before_each(() => {
  inventory = game.create_inventory(1)
})
after_each(() => {
  inventory.destroy()
  _deleteAllProjects()
})

function createBook(blueprints: TestBlueprint[]): LuaItemStack {
  const book = inventory[0]
  book.set_stack("blueprint-book")
  const bookInventory = book.get_inventory(defines.inventory.item_main)!
  for (const { entities, tiles } of blueprints) {
    bookInventory.insert("blueprint")
    const blueprint = bookInventory[bookInventory.length - 1]
    if (entities) {
      blueprint.set_blueprint_entities(entities.map((entity, i) => ({ ...entity, entity_number: i + 1 })))
    }
    if (tiles) blueprint.set_blueprint_tiles(tiles)
  }
  return book
}

function importBook(blueprints: TestBlueprint[]): Project {
  return convertBookToProjectDataOnly(createBook(blueprints))
}

function rebuildAllStagesNow(project: Project): void {
  for (const stage of $range(1, project.settings.stageCount())) {
    rebuildStage(project.getStage(stage)!)
  }
}

function tilesInArea(name: string, from: Position, to: Position): TileWrite[] {
  const result: TileWrite[] = []
  for (const x of $range(from.x, to.x)) {
    for (const y of $range(from.y, to.y)) {
      result.push({ name, position: { x, y } })
    }
  }
  return result
}

function starterArea(): TileWrite[] {
  return tilesInArea(foundation, Pos(-5, -5), Pos(4, 4))
}

function getTile(project: Project, x: number, y: number, stage: StageNumber): string | nil {
  return project.content.tiles.get(x, y)?.getTileAtStage(stage)
}

function getWorldTile(project: Project, x: number, y: number, stage: StageNumber): string {
  return project.getStage(stage)!.getSurface().get_tile(x, y).name
}

function findEntities(project: Project, name: string): ProjectEntity[] {
  return project.content.allEntities().filter((entity) => entity.firstValue.name == name)
}

function getOnlyEntity(project: Project, name: string): ProjectEntity {
  const entities = findEntities(project, name)
  expect(entities).toHaveLength(1)
  return entities[0]
}

function assertHubInAllStages(project: Project): void {
  const hubEntity = getOnlyEntity(project, "space-platform-hub")
  expect(hubEntity.firstStage).toBe(1)
  expect(hubEntity.lastStage).toBeNil()
  for (const stage of $range(1, project.settings.stageCount())) {
    expect(project.getWorldEntities().getWorldEntity(hubEntity, stage)?.name).toBe("space-platform-hub")
  }
}

describe("space platform book", () => {
  test("entities outside the starter foundation are built on imported foundation", () => {
    const extension = tilesInArea(foundation, Pos(5, 0), Pos(20, 0))
    const project = importBook([
      { entities: [hub], tiles: starterArea() },
      {
        entities: [hub, { name: "transport-belt", position: { x: 20.5, y: 0.5 } }],
        tiles: [...starterArea(), ...extension],
      },
    ])
    rebuildAllStagesNow(project)

    expect(project.settings.isSpacePlatform()).toBe(true)
    expect(getTile(project, 20, 0, 1)).toBeNil()
    expect(getTile(project, 20, 0, 2)).toBe(foundation)
    expect(getWorldTile(project, 20, 0, 1)).toBe("empty-space")
    expect(getWorldTile(project, 20, 0, 2)).toBe(foundation)
    const belt = getOnlyEntity(project, "transport-belt")
    expect(belt.firstStage).toBe(2)
    expect(project.getWorldEntities().hasErrorAt(belt, 2)).toBe(false)
    assertHubInAllStages(project)
  })

  test("does not restore starter foundation missing from the blueprint", () => {
    const tiles = starterArea().filter(({ position }) => (position as Position).x != -5)
    const project = importBook([
      { entities: [hub], tiles },
      { entities: [hub], tiles },
    ])
    rebuildAllStagesNow(project)

    for (const stage of $range(1, 2)) {
      expect(getTile(project, -5, 0, stage)).toBeNil()
      expect(getWorldTile(project, -5, 0, stage)).toBe("empty-space")
      expect(getWorldTile(project, -4, 0, stage)).toBe(foundation)
    }
  })

  test("uses starter foundation until the first blueprint with tiles", () => {
    const tiles = starterArea().filter(({ position }) => (position as Position).x != -5)
    const project = importBook([{ entities: [hub] }, { entities: [hub] }, { entities: [hub], tiles }])
    rebuildAllStagesNow(project)

    expect(getWorldTile(project, -5, 0, 1)).toBe(foundation)
    expect(getWorldTile(project, -5, 0, 2)).toBe(foundation)
    expect(getWorldTile(project, -5, 0, 3)).toBe("empty-space")
    expect(getWorldTile(project, -4, 0, 3)).toBe(foundation)
  })

  test.each([1, 2])("hub is in every stage when blueprint %s has no hub", (hublessStage) => {
    const belt: TestEntity = { name: "transport-belt", position: { x: 4.5, y: 4.5 } }
    const blueprints: TestBlueprint[] = [1, 2, 3].map((stage) => ({
      entities: stage == hublessStage ? [belt] : [hub],
      tiles: starterArea(),
    }))
    const project = importBook(blueprints)
    rebuildAllStagesNow(project)

    expect(project.settings.isSpacePlatform()).toBe(true)
    expect(project.settings.stageCount()).toBe(3)
    assertHubInAllStages(project)
    const beltEntity = getOnlyEntity(project, "transport-belt")
    expect(beltEntity.firstStage).toBe(hublessStage)
    expect(beltEntity.lastStage).toBe(hublessStage)
  })

  test("uses the hub's quality", () => {
    const project = importBook([{ entities: [{ ...hub, quality: "legendary" }] }])
    rebuildAllStagesNow(project)

    const settings = project.settings.surfaceSettings as SpacePlatformSettings
    expect(settings.starterPack.quality).toBe("legendary")
    const hubEntity = getOnlyEntity(project, "space-platform-hub")
    assertEntityCorrect(project, hubEntity, false, getProjectServices(project).worldPresentation)
  })
})

describe("entity changes in later stages", () => {
  const assembler: TestEntity = { name: "assembling-machine-2", position: { x: 0.5, y: 0.5 } }

  test("recipe can change, be removed, and stay the same", () => {
    const project = importBook([
      { entities: [{ ...assembler, recipe: "iron-gear-wheel" }] },
      { entities: [{ ...assembler, recipe: "copper-cable" }] },
      { entities: [{ ...assembler, recipe: "copper-cable" }] },
      { entities: [assembler] },
    ])
    rebuildAllStagesNow(project)

    const entity = getOnlyEntity(project, "assembling-machine-2")
    expect(entity.firstStage).toBe(1)
    expect(entity.lastStage).toBeNil()
    const recipes = [1, 2, 3, 4].map(
      (stage) => (entity.getValueAtStage(stage) as AssemblingMachineEntity).recipe ?? "none",
    )
    expect(recipes).toEqual(["iron-gear-wheel", "copper-cable", "copper-cable", "none"])
    expect(entity.hasStageDiff(3)).toBe(false)
    assertEntityCorrect(project, entity, false, getProjectServices(project).worldPresentation)
  })

  test("name, quality, and recipe can all change in the same stage", () => {
    const project = importBook([
      { entities: [{ ...assembler, recipe: "iron-gear-wheel" }] },
      { entities: [{ ...assembler, name: "assembling-machine-3", quality: "rare", recipe: "copper-cable" }] },
    ])
    rebuildAllStagesNow(project)

    const entity = getOnlyEntity(project, "assembling-machine-2")
    const value = entity.getValueAtStage(2) as AssemblingMachineEntity
    expect(value.name).toBe("assembling-machine-3")
    expect(value.quality).toBe("rare")
    expect(value.recipe).toBe("copper-cable")
    assertEntityCorrect(project, entity, false, getProjectServices(project).worldPresentation)
  })

  test("non-module item requests only apply to their own stage", () => {
    const chest: TestEntity = { name: "iron-chest", position: { x: 0.5, y: 0.5 } }
    const items = [simpleInsertPlan(defines.inventory.chest, "iron-plate", 0)]
    const project = importBook([{ entities: [chest] }, { entities: [{ ...chest, items }] }, { entities: [chest] }])

    const entity = getOnlyEntity(project, "iron-chest")
    expect(entity.hasStageDiff()).toBe(false)
    expect(entity.firstValue.items).toBeNil()
    expect(entity.getUnstagedValue(1)).toBeNil()
    expect(entity.getUnstagedValue(2)?.items?.length).toBe(1)
    expect(entity.getUnstagedValue(3)).toBeNil()
  })

  test("different entity numbers in wires are not a change", () => {
    const pole1: TestEntity = { name: "small-electric-pole", position: { x: 0.5, y: 0.5 } }
    const pole2: TestEntity = { name: "small-electric-pole", position: { x: 3.5, y: 0.5 } }
    const chest: TestEntity = { name: "iron-chest", position: { x: 1.5, y: 0.5 } }
    const copper = defines.wire_connector_id.pole_copper
    const project = importBook([
      { entities: [{ ...pole1, wires: [[1, copper, 2, copper]] }, pole2] },
      { entities: [chest, { ...pole1, wires: [[2, copper, 3, copper]] }, pole2] },
    ])
    rebuildAllStagesNow(project)

    const poles = findEntities(project, "small-electric-pole")
    expect(poles).toHaveLength(2)
    for (const pole of poles) {
      expect(pole.hasStageDiff()).toBe(false)
      expect(pole.firstValue).toEqual({ name: "small-electric-pole" })
      expect(table_size(pole.wireConnections!)).toBe(1)
      assertEntityCorrect(project, pole, false, getProjectServices(project).worldPresentation)
    }
  })

  test("underground belt can be upgraded but keeps its type", () => {
    const underground: TestEntity = { name: "underground-belt", position: { x: 0.5, y: 0.5 }, type: "input" }
    const project = importBook([
      { entities: [underground] },
      { entities: [{ ...underground, name: "fast-underground-belt", type: "output" }] },
    ])

    const entity = getOnlyEntity(project, "underground-belt")
    expect(entity.getValueAtStage(2)).toEqual({ name: "fast-underground-belt", type: "input" })
  })
})

describe("normal book", () => {
  const chest: TestEntity = { name: "iron-chest", position: { x: 0.5, y: 0.5 } }
  const concrete = tilesInArea("concrete", Pos(0, 0), Pos(1, 0))

  test("imports as a normal project with staged tiles", () => {
    const project = importBook([
      { entities: [chest] },
      { entities: [chest], tiles: concrete },
      { entities: [chest] },
      { entities: [chest], tiles: [concrete[0]] },
    ])
    rebuildAllStagesNow(project)

    expect(project.settings.isSpacePlatform()).toBe(false)
    expect([1, 2, 3, 4].map((stage) => getTile(project, 1, 0, stage) ?? "none")).toEqual([
      "none",
      "concrete",
      "concrete",
      "none",
    ])
    expect(getTile(project, 0, 0, 4)).toBe("concrete")
    expect(getWorldTile(project, 1, 0, 3)).toBe("concrete")
    expect(getWorldTile(project, 1, 0, 4)).not.toBe("concrete")
  })

  test("blueprint with only tiles becomes a stage, empty blueprint does not", () => {
    const project = importBook([{ entities: [chest] }, {}, { tiles: concrete }])

    expect(project.settings.stageCount()).toBe(2)
    expect(getTile(project, 0, 0, 2)).toBe("concrete")
    expect(getOnlyEntity(project, "iron-chest").lastStage).toBe(1)
  })
})
