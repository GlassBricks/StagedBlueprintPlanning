// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BoundingBox, LuaEntity } from "factorio:runtime"
import { direction_vectors, oppositedirection } from "util"
import { Prototypes } from "../../constants"
import { EntityIdentification } from "../../entity/Entity"
import {
  isMovableEntity,
  isPreviewEntity,
  movableTypes,
  OnPrototypeInfoLoaded,
  PrototypeInfo,
  RotationType,
} from "../../entity/prototype-info"
import { getRegisteredProjectEntity } from "../../entity/registration"
import { getUndergroundDirection } from "../../entity/underground-direction"
import { isEmpty, PRecord, RegisterClass } from "../../lib"
import { BBox, Position } from "../../lib/geometry"
import { WorldEntityLookup } from "../world/WorldPresentation"
import { LinkedMap2D, Map2D, newLinkedMap2d, newMap2d, ReadonlyMap2D } from "./map2d"
import { EntityId, ProjectEntity, StageNumber, UndergroundBeltProjectEntity } from "./ProjectEntity"
import { ProjectTile } from "./ProjectTile"
import { normalizeStagedData } from "./staged-data-normalize"
import { findWireConnection, ProjectWireConnection } from "./wire-connection"

export interface ProjectContent {
  hasEntity(entity: ProjectEntity): boolean
  findById(id: EntityId): ProjectEntity | nil

  findCompatibleEntity(
    entityName: string,
    position: Position,
    direction: defines.direction | nil,
    stage: StageNumber,
  ): ProjectEntity | nil
  findCompatibleWithLuaEntity(
    entity: EntityIdentification,
    previousDirection: defines.direction | nil,
    stage: StageNumber,
  ): ProjectEntity | nil
  findEntityExact(
    entity: LuaEntity,
    position: Position,
    stage: StageNumber,
    worldEntities: WorldEntityLookup,
  ): ProjectEntity | nil

  findCompatibleFromPreview(previewEntity: LuaEntity, stage: StageNumber): ProjectEntity | nil
  findCompatibleFromPreviewOrLuaEntity(entity: LuaEntity, stage: StageNumber): ProjectEntity | nil

  /** All underground belts on the axis of `entity` up to `distance` tiles away, at any stage, including itself. */
  findUndergroundsInLine(entity: UndergroundBeltProjectEntity, distance: number): UndergroundBeltProjectEntity[]

  countNumEntities(): number
  /** A snapshot. If something in a loop over it can delete other entities, check `hasEntity`. */
  allEntities(): ProjectEntity[]

  tiles: ReadonlyMap2D<ProjectTile>
  /**
   * Will return slightly larger than actual
   */
  computeBoundingBox(): BoundingBox | nil

  /** Only for `ContentMutator`, and for `adoptWires`. */
  _asMut(): InternalProjectContent
}

/** Raw writes, which check no rules and notify nobody. To change the content, use `ContentMutator`. */
export interface InternalProjectContent extends ProjectContent {
  readonly byId: ReadonlyLuaMap<EntityId, ProjectEntity>
  readonly epoch: number
  readonly tiles: Map2D<ProjectTile>

  addToIndex(entity: ProjectEntity): void
  removeFromIndex(entity: ProjectEntity): void
  setPosition(entity: ProjectEntity, position: Position): void
  renewEpoch(): void

  /**
   * Adds wires that Factorio made in the world, if both ends are in the content and it does not have them yet. This is
   * for use while updating the world, which must then update these wires too.
   */
  adoptWires(wires: readonly ProjectWireConnection[]): void
}

let nameToCategory: PrototypeInfo["nameToCategory"]
let pasteCompatibleRotations: PrototypeInfo["rotationTypes"]
OnPrototypeInfoLoaded.addListener((i) => {
  ;({ nameToCategory, rotationTypes: pasteCompatibleRotations } = i)
})

/** Random, as a deletion tag can come from another save, in a blueprint. */
export function newEpoch(): number {
  return math.random(2 ** 31 - 1)
}

@RegisterClass("EntityMap")
class ProjectContentImpl implements InternalProjectContent {
  readonly byPosition: LinkedMap2D<ProjectEntity> = newLinkedMap2d()
  byId = new LuaMap<EntityId, ProjectEntity>()
  /**
   * Changes whenever stages change, so that undo data from before is not applied.
   */
  epoch = newEpoch()
  tiles = newMap2d<ProjectTile>()

  hasEntity(entity: ProjectEntity): boolean {
    return this.byId.get(entity.id) == entity
  }
  findById(id: EntityId): ProjectEntity | nil {
    return this.byId.get(id)
  }

  findCompatibleEntity(
    entityName: string,
    position: Position,
    direction: defines.direction | nil,
    stage: StageNumber,
  ): ProjectEntity | nil {
    const { x, y } = position
    let cur = this.byPosition.get(x, y)
    if (!cur) return
    const category = nameToCategory.get(entityName)

    let candidate: ProjectEntity | nil = nil
    // out of possible candidates, find one with the smallest firstStage

    while (cur != nil) {
      const name = cur.firstValue.name
      if (
        (direction == nil || direction == cur.direction) &&
        (cur.lastStage == nil || cur.lastStage >= stage) &&
        (name == entityName || (category && nameToCategory.get(name) == category)) &&
        (candidate == nil || cur.firstStage < candidate.firstStage)
      ) {
        candidate = cur
      }
      cur = cur._next
    }
    return candidate
  }
  findCompatibleWithLuaEntity(
    entity: EntityIdentification,
    previousDirection: defines.direction | nil,
    stage: StageNumber,
  ): ProjectEntity | nil {
    const type = entity.type
    if (type == "underground-belt") {
      const found = this.findCompatibleEntity(type, entity.position, nil, stage)
      if (
        found &&
        getUndergroundDirection(found.direction, (found as UndergroundBeltProjectEntity).firstValue.type) ==
          getUndergroundDirection(entity.direction, entity.belt_to_ground_type)
      )
        return found
      return nil
    }
    if (movableTypes.has(type)) {
      if (entity.object_name == "LuaEntity") {
        const registered = getRegisteredProjectEntity(entity as LuaEntity)
        if (registered && this.hasEntity(registered)) return registered
      }
      return nil
    }
    // now, worldDirection == savedDirection
    const name = entity.name
    const pasteRotatableType = pasteCompatibleRotations.get(name)
    if (pasteRotatableType == nil) {
      return this.findCompatibleEntity(name, entity.position, previousDirection ?? entity.direction, stage)
    }
    if (pasteRotatableType == RotationType.AnyDirection) {
      return this.findCompatibleEntity(name, entity.position, nil, stage)
    }
    if (pasteRotatableType == RotationType.Flippable) {
      const direction = previousDirection ?? entity.direction
      const position = entity.position
      if (direction % 4 == 2) {
        // if diagonal, we _do_ care about the direction
        return this.findCompatibleEntity(name, position, direction, stage)
      }
      return (
        this.findCompatibleEntity(name, position, direction, stage) ??
        this.findCompatibleEntity(name, position, oppositedirection(direction), stage)
      )
    }
  }

  findCompatibleFromPreview(previewEntity: LuaEntity, stage: StageNumber): ProjectEntity | nil {
    const actualName = previewEntity.name.substring(Prototypes.PreviewEntityPrefix.length)
    const direction = isMovableEntity(actualName) ? 0 : previewEntity.direction
    return this.findCompatibleEntity(actualName, previewEntity.position, direction, stage)
  }

  findCompatibleFromPreviewOrLuaEntity(entity: LuaEntity, stage: StageNumber): ProjectEntity | nil {
    if (isPreviewEntity(entity)) {
      return this.findCompatibleFromPreview(entity, stage)
    }
    return this.findCompatibleWithLuaEntity(entity, nil, stage)
  }

  findEntityExact(
    entity: LuaEntity,
    position: Position,
    stage: StageNumber,
    worldEntities: WorldEntityLookup,
  ): ProjectEntity | nil {
    let cur = this.byPosition.get(position.x, position.y)
    while (cur != nil) {
      if (worldEntities.getWorldOrPreviewEntity(cur, stage) == entity) return cur
      cur = cur._next
    }
    return nil
  }

  findUndergroundsInLine(entity: UndergroundBeltProjectEntity, distance: number): UndergroundBeltProjectEntity[] {
    const { x, y } = entity.position
    const [dx, dy] = direction_vectors[entity.direction]
    const axis = entity.direction % defines.direction.south
    const result: UndergroundBeltProjectEntity[] = []
    for (const i of $range(-distance, distance)) {
      let cur = this.byPosition.get(x + i * dx, y + i * dy)
      while (cur != nil) {
        if (cur.isUndergroundBelt() && cur.direction % defines.direction.south == axis) result.push(cur)
        cur = cur._next
      }
    }
    return result
  }

  countNumEntities(): number {
    return table_size(this.byId)
  }
  allEntities(): ProjectEntity[] {
    const result: ProjectEntity[] = []
    for (const [, entity] of this.byId) result.push(entity)
    return result
  }

  computeBoundingBox(): BoundingBox | nil {
    if (this.byId.isEmpty() && isEmpty(this.tiles)) return nil
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity
    for (const [, entity] of this.byId) {
      const { x, y } = entity.position
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
    for (const [x, row] of pairs<PRecord<number, PRecord<number, ProjectTile>>>(this.tiles)) {
      for (const [y] of pairs(row)) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
    return BBox.expand(BBox.coords(minX, minY, maxX, maxY), 20)
  }

  _asMut(): InternalProjectContent {
    return this
  }

  addToIndex(entity: ProjectEntity): void {
    this.byId.set(entity.id, entity)
    const { x, y } = entity.position
    this.byPosition.add(x, y, entity)
  }

  removeFromIndex(entity: ProjectEntity): void {
    this.byId.delete(entity.id)
    const { x, y } = entity.position
    this.byPosition.delete(x, y, entity)
  }

  setPosition(entity: ProjectEntity, position: Position): void {
    const { x, y } = entity.position
    this.byPosition.delete(x, y, entity)
    entity._asMut().position = position
    this.byPosition.add(position.x, position.y, entity)
  }

  renewEpoch(): void {
    this.epoch = newEpoch()
  }

  adoptWires(wires: readonly ProjectWireConnection[]): void {
    for (const wire of wires) {
      const { fromEntity, fromId, toEntity, toId } = wire
      if (!this.hasEntity(fromEntity) || !this.hasEntity(toEntity)) continue
      if (findWireConnection(fromEntity, fromId, toEntity, toId)) continue
      fromEntity._asMut().addOneWayWireConnection(wire)
      toEntity._asMut().addOneWayWireConnection(wire)
    }
  }

  __tostring(): string {
    return `ProjectContent(${this.countNumEntities()} entities)`
  }
}

export function _assertCorrect(content: ProjectContent): void {
  assume<ProjectContentImpl>(content)
  for (const [id, entity] of content.byId) {
    assert(entity.id == id)
    assert(!entity.lastStage || entity.firstStage <= entity.lastStage, "The last stage is before the first stage")
    assert(!normalizeStagedData(entity._asMut()), "The staged data was not normalized")
    const points = entity.wireConnections
    if (points) {
      for (const [otherEntity, connections] of points) {
        assert(content.hasEntity(otherEntity))
        for (const connection of connections) {
          assert(otherEntity.wireConnections?.get(entity)?.has(connection))
        }
      }
    }
  }
}

export function newProjectContent(): ProjectContent {
  return new ProjectContentImpl()
}
