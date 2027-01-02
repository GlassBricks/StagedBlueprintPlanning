// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import {
  BlueprintEntity,
  BoundingBox,
  LuaEntity,
  LuaPlayer,
  LuaSurface,
  SurfaceCreateEntity,
  UnitNumber,
} from "factorio:runtime"
import expect from "tstl-expect"
import { oppositedirection } from "util"
import { CustomInputs, Prototypes } from "../../constants"
import { Entity, LuaEntityInfo } from "../../entity/Entity"
import { isPreviewEntity } from "../../entity/prototype-info"
import { canBeAnyDirection, saveEntity } from "../../entity/save-load"
import { assert, Events } from "../../lib"
import { Pos, Position } from "../../lib/geometry"
import { ProjectEntity, StageNumber } from "../../project/content/ProjectEntity"
import { luaEntityPossiblyUpdated } from "../../project/event-handlers"
import { _deleteAllProjects, createProject, getStageAtSurface, Project } from "../../project/Project"
import { getProjectServices } from "../../project/project-services"
import { worldUpdated } from "../../project/world/ProjectMutator"
import { HighlightTypes } from "../../project/world/world-entity-types"
import { WorldPresentation } from "../../project/world/WorldPresentation"
import {
  assertConfigChangedHighlightsCorrect,
  assertErrorHighlightsCorrect,
  assertItemRequestHighlightsCorrect,
  assertLastStageHighlightCorrect,
  assertNoHighlightsAfterLastStage,
} from "../project/world/entity-highlight-test-util"

function getAreaOf(entities: readonly LuaEntity[]): BoundingBox {
  let { left_top, right_bottom } = entities[0].bounding_box
  for (const { bounding_box: box } of entities) {
    left_top = Pos(math.min(left_top.x, box.left_top.x), math.min(left_top.y, box.left_top.y))
    right_bottom = Pos(math.max(right_bottom.x, box.right_bottom.x), math.max(right_bottom.y, box.right_bottom.y))
  }
  return { left_top, right_bottom }
}

function iterateTypeIsEmpty(wp: WorldPresentation, entity: ProjectEntity, type: keyof HighlightTypes): boolean {
  for (const [,] of wp.entityStorage.iterateType(entity, type)) return false
  return true
}

export function countWorldUpdates(fn: () => void): number {
  let numUpdates = 0
  const listener = () => {
    numUpdates++
  }
  worldUpdated.addListener(listener)
  fn()
  worldUpdated.removeListener(listener)
  return numUpdates
}

export function applyDiffViaWorld(
  wp: WorldPresentation,
  entity: ProjectEntity,
  stage: StageNumber,
  applyFn: (worldEntity: LuaEntity) => void,
): void {
  const worldEntity = wp.getWorldEntity(entity, stage)
  assert(worldEntity, "world entity must exist at stage")
  applyFn(worldEntity)
  luaEntityPossiblyUpdated(worldEntity, nil)
}

/** `expectError` is the first stage with an error. */
export function assertEntityCorrect(
  project: Project,
  entity: ProjectEntity,
  expectError: number | false | "any",
  wp: WorldPresentation,
): void {
  const { firstValue, position, direction, firstStage } = entity
  expect(project.content.findCompatibleEntity(firstValue.name, position, direction, firstStage)).toBe(entity)

  let hasError: number | false = false
  for (const stage of $range(1, entity.lastStageWith(project.settings))) {
    const worldEntity = wp.getWorldOrPreviewEntity(entity, stage)!
    assert(worldEntity, `entity does not exist at stage ${stage}`)
    const isPreview = isPreviewEntity(worldEntity)
    const value = entity.getValueAtStage(stage)
    if (value == nil) {
      assert(isPreview, `entity must be preview at stage ${stage}`)
    } else if (isPreview) {
      assert(wp.hasErrorAt(entity, stage), `entity must have error at stage ${stage} to be preview`)
      hasError ||= stage
    } else if (wp.hasErrorAt(entity, stage)) {
      assert(
        worldEntity.type == "underground-belt",
        "Only underground belt currently can have error with existing entity",
      )
      assert(entity.isUndergroundBelt())
      hasError ||= stage
      const type = worldEntity.belt_to_ground_type
      const oppositeType = type == "input" ? "output" : "input"
      expect(entity.direction).toBe(oppositedirection(worldEntity.direction))
      expect(entity.firstValue.type).toBe(oppositeType)
    } else {
      const [savedValue, savedUnstagedValue] = saveEntity(worldEntity)
      expect(savedValue).toEqual(value)
      expect(savedUnstagedValue).toEqual(entity.getUnstagedValue(stage))
      if (!canBeAnyDirection(worldEntity)) {
        expect(worldEntity.direction).toBe(entity.direction)
      }
    }
    if (isPreview) {
      expect(worldEntity.name).toBe(Prototypes.PreviewEntityPrefix + (value ?? entity.firstValue).name)
    }
    expect(worldEntity.position).comment(`preview at stage ${stage}`).toEqual(entity.position)
    if (isPreview) {
      expect(worldEntity.direction).toEqual(entity.getPreviewDirection())
    } else if (entity.isUndergroundBelt() && wp.hasErrorAt(entity, stage)) {
      expect(worldEntity.direction).toEqual(oppositedirection(entity.direction))
    } else if (!canBeAnyDirection(worldEntity)) {
      expect(worldEntity.direction).toEqual(entity.direction)
    }
  }

  if (expectError != "any") expect(hasError).toBe(expectError)

  for (const stage of $range(entity.lastStageWith(project.settings) + 1, project.settings.stageCount())) {
    expect(wp.getWorldOrPreviewEntity(entity, stage)).toBeNil()
  }

  assertErrorHighlightsCorrect(entity, entity.lastStageWith(project.settings), wp)
  assertConfigChangedHighlightsCorrect(entity, entity.lastStageWith(project.settings), wp)
  assertLastStageHighlightCorrect(entity, wp)
  assertNoHighlightsAfterLastStage(entity, project.settings.stageCount(), wp)
  assertItemRequestHighlightsCorrect(entity, entity.lastStageWith(project.settings), wp)

  const wireConnections = entity.wireConnections
  if (!wireConnections) {
    for (const stage of $range(entity.firstStage, entity.lastStageWith(project.settings))) {
      const worldEntity = wp.getWorldEntity(entity, stage)
      if (!worldEntity) continue
      for (const [, connectionPoint] of pairs(worldEntity.get_wire_connectors(false))) {
        expect(connectionPoint.connection_count).toBe(0)
      }
    }
  } else {
    for (const stage of $range(entity.firstStage, entity.lastStageWith(project.settings))) {
      const thisWorldEntity = wp.getWorldEntity(entity, stage)
      if (!thisWorldEntity) continue

      const expectedConnections = Object.entries(wireConnections).flatMap(([otherEntity, connections]) => {
        const otherWorldEntity = wp.getWorldEntity(otherEntity, stage)
        if (!otherWorldEntity) return []
        return Object.keys(connections).map((connection) => ({
          toId: connection.toId,
          otherEntity: otherWorldEntity.unit_number!,
        }))
      })

      const actualConnections: {
        toId: defines.wire_connector_id
        otherEntity: UnitNumber
      }[] = []
      for (const [, connectionPoint] of pairs(thisWorldEntity.get_wire_connectors(false))) {
        for (const connection of connectionPoint.connections) {
          actualConnections.push({
            toId: connection.target.wire_connector_id,
            otherEntity: connection.target.owner.unit_number!,
          })
        }
      }
      for (const connections of [expectedConnections, actualConnections]) {
        connections.sort((a, b) => (a.toId != b.toId ? a.toId - b.toId : a.otherEntity - b.otherEntity))
      }

      expect(actualConnections).toEqual(expectedConnections)
    }
  }
}

export function assertEntityNotPresent(project: Project, entity: ProjectEntity, wp: WorldPresentation): void {
  const found = project.content.findCompatibleEntity(entity.firstValue.name, entity.position, entity.direction, 1)
  expect(found).toBeNil()

  for (const stage of $range(1, entity.lastStageWith(project.settings))) {
    expect(wp.getWorldOrPreviewEntity(entity, stage)).toBeNil()
  }
  expect(iterateTypeIsEmpty(wp, entity, "errorOutline")).toBe(true)
  expect(iterateTypeIsEmpty(wp, entity, "errorElsewhereIndicator")).toBe(true)
}

export interface EntityTestContext {
  project: Project
  surfaces: LuaSurface[]
  player: LuaPlayer
  wp: WorldPresentation
  assertEntityCorrect(entity: ProjectEntity, expectError: number | false): void
  assertEntityNotPresent(entity: ProjectEntity): void
  createEntity(stage: StageNumber, args?: Partial<SurfaceCreateEntity>): LuaEntity
  buildEntity<T extends BlueprintEntity = BlueprintEntity>(
    stage: StageNumber,
    args?: Partial<SurfaceCreateEntity>,
  ): ProjectEntity<T>
  /** Builds as the player does, which adds an undo item. */
  buildByHand(stage: StageNumber, item: string, position: Position, direction?: defines.direction): void
  /** As if the player selected `worldEntities`, which must be in the same stage. */
  useTool(event: SelectionEvent, item: string, worldEntities: readonly LuaEntity[]): void
  /** Adds the wire, or removes it if it exists. */
  dragWire(wire: "red-wire" | "green-wire" | "copper-wire", from: LuaEntity, to: LuaEntity): void
}

export type SelectionEvent =
  | "on_player_selected_area"
  | "on_player_alt_selected_area"
  | "on_player_reverse_selected_area"
  | "on_player_alt_reverse_selected_area"

/** Adds a world entity to its project, as if another mod had just built it. */
export function raiseBuilt<T extends Entity = BlueprintEntity>(luaEntity: LuaEntity): ProjectEntity<T> {
  const stage = getStageAtSurface(luaEntity.surface_index)
  assert(stage, "entity is not in a stage")
  // Adding it can replace the world entity.
  const saved: LuaEntityInfo = {
    name: luaEntity.name,
    type: luaEntity.type,
    position: luaEntity.position,
    direction: luaEntity.direction,
    belt_to_ground_type: luaEntity.type == "underground-belt" ? luaEntity.belt_to_ground_type : nil,
    surface: luaEntity.surface,
  }
  Events.raiseFakeEventNamed("script_raised_built", { entity: luaEntity })
  const queryEntity = luaEntity.valid ? luaEntity : saved
  const entity = stage.project.content.findCompatibleWithLuaEntity(queryEntity, nil, stage.stageNumber)
  assert(entity, "entity was not added")
  return entity as ProjectEntity<T>
}

export function setupEntityIntegrationTest(numStages = 6): EntityTestContext {
  const pos = Pos(10.5, 10.5)
  let defaultName = "inserter"

  const ctx: EntityTestContext = {
    project: nil!,
    surfaces: nil!,
    player: nil!,
    wp: nil!,
    assertEntityCorrect(entity: ProjectEntity, expectError: number | false) {
      assertEntityCorrect(ctx.project, entity, expectError, ctx.wp)
    },
    assertEntityNotPresent(entity: ProjectEntity) {
      assertEntityNotPresent(ctx.project, entity, ctx.wp)
    },
    createEntity(stage: StageNumber, args?: Partial<SurfaceCreateEntity>): LuaEntity {
      const params = {
        name: args?.name ?? defaultName ?? error("defaultName not set"),
        position: pos,
        force: "player",
        direction: defines.direction.east,
        ...args,
      }
      const entity = ctx.surfaces[stage - 1].create_entity(params)
      assert(entity, "created entity")
      const proto = prototypes.entity[params.name as string]
      if (proto.type == "inserter") {
        entity.inserter_stack_size_override = 1
        entity.inserter_filter_mode = "whitelist"
      }
      return entity
    },
    buildEntity<T extends BlueprintEntity = BlueprintEntity>(
      stage: StageNumber,
      args?: Partial<SurfaceCreateEntity>,
    ): ProjectEntity<T> {
      const entity = raiseBuilt<T>(ctx.createEntity(stage, args))
      expect(entity.firstStage).toBe(stage)
      return entity
    },
    buildByHand(stage: StageNumber, item: string, position: Position, direction?: defines.direction): void {
      ctx.player.teleport([0, 0], ctx.surfaces[stage - 1])
      ctx.player.cursor_stack!.set_stack(item)
      ctx.player.build_from_cursor({ position, direction })
      ctx.player.cursor_stack!.clear()
    },
    useTool(event: SelectionEvent, item: string, worldEntities: readonly LuaEntity[]): void {
      const { player } = ctx
      const { surface } = worldEntities[0]
      // Its undo item belongs to the surface that the player is on.
      player.teleport([0, 0], surface)
      Events.raiseFakeEventNamed(event, {
        player_index: player.index,
        item,
        entities: [...worldEntities],
        tiles: [],
        surface,
        area: getAreaOf(worldEntities),
      })
    },
    dragWire(wire: string, from: LuaEntity, to: LuaEntity): void {
      const { player } = ctx
      player.teleport(from.position, from.surface)
      player.cursor_stack!.set_stack(wire)
      for (const entity of [from, to]) {
        player.selected = entity
        assert(player.drag_wire({ position: entity.position }), "wire was not dragged")
        Events.raiseFakeEventNamed(CustomInputs.Build as never, { player_index: player.index } as never)
      }
      player.cursor_stack!.clear()
      player.selected = nil
    },
  }

  before_each(() => {
    ctx.player?.cursor_stack?.clear()
    ctx.surfaces?.forEach((surface) => {
      surface.find_entities().forEach((e) => e.destroy())
    })
    _deleteAllProjects()
  })

  before_each(() => {
    ctx.project = createProject("test", numStages)
    ctx.surfaces = ctx.project.getAllStages().map((stage) => stage.getSurface())
    ctx.player = game.players[1]
    ctx.wp = getProjectServices(ctx.project).worldPresentation
  })

  before_each(() => {
    defaultName = "inserter"
  })

  return ctx
}
