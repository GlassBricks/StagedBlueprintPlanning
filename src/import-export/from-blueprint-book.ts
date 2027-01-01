// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { BlueprintEntity, LuaItemStack, TilePosition } from "factorio:runtime"
import { updateBasicBlueprintSettings } from "../blueprints/edit-blueprint-settings"
import { Entity, UndergroundBeltEntity } from "../entity/Entity"
import { isPersistentEntity, isSpacePlatformHub } from "../entity/prototype-info"
import { normalizeBlueprintEntity } from "../entity/save-load"
import { Mutable, shallowCopy } from "../lib"
import { ContentMutator } from "../project/content/ContentMutator"
import { newProjectContent } from "../project/content/ProjectContent"
import { newProjectEntity, ProjectEntity, StageNumber } from "../project/content/ProjectEntity"
import { createProjectTile, ProjectTile } from "../project/content/ProjectTile"
import { createProject, Project } from "../project/Project"
import { getFirstStarterPack, SpacePlatformSettings } from "../project/world/surfaces"

interface ImportedTile {
  readonly name: string
  readonly position: TilePosition
}

export function convertBookToProjectDataOnly(stack: LuaItemStack): Project {
  const blueprintStacks = getNonEmptyBlueprints(stack)
  const entitiesByStage = blueprintStacks.map((blueprint) => blueprint.get_blueprint_entities() ?? [])
  const platformSettings = getPlatformSettings(entitiesByStage)

  const content = newProjectContent()
  const mutator = new ContentMutator(content, nil)
  importEntities(mutator, entitiesByStage)
  importTiles(mutator, getTilesByStage(blueprintStacks, platformSettings))

  const project = createProject(stack.label ?? "", blueprintStacks.length, platformSettings, content)
  importStageSettings(project, blueprintStacks)
  return project
}

function getNonEmptyBlueprints(stack: LuaItemStack): LuaItemStack[] {
  if (!(stack.valid && stack.valid_for_read && stack.is_blueprint_book)) {
    const name = stack.valid_for_read ? stack.name : "<empty stack>"
    error("Not a blueprint book; found " + name)
  }
  const inv = stack.get_inventory(defines.inventory.item_main)
  if (!inv) error("No blueprint book inventory found")

  const blueprintStacks: LuaItemStack[] = []
  for (let i = 1; i <= inv.length; i++) {
    const blueprintStack = inv[i - 1]
    if (blueprintStack.valid && blueprintStack.valid_for_read && isNonEmptyBlueprint(blueprintStack)) {
      blueprintStacks.push(blueprintStack)
    }
  }
  return blueprintStacks
}

function isNonEmptyBlueprint(stack: LuaItemStack): boolean {
  return stack.is_blueprint && (stack.get_blueprint_entity_count() > 0 || getBlueprintTiles(stack) != nil)
}

function getBlueprintTiles(stack: LuaItemStack): ImportedTile[] | nil {
  const tiles = stack.get_blueprint_tiles()
  return tiles && tiles.length > 0 ? tiles : nil
}

function getPlatformSettings(entitiesByStage: BlueprintEntity[][]): SpacePlatformSettings | nil {
  const starterPack = getFirstStarterPack()
  if (starterPack == nil) return nil

  for (const entities of entitiesByStage) {
    const hub = entities.find((entity) => isSpacePlatformHub(entity.name))
    if (hub) {
      return {
        type: "spacePlatform",
        starterPack: { name: starterPack, quality: hub.quality ?? "normal" },
      }
    }
  }
  return nil
}

function importEntities(mutator: ContentMutator, entitiesByStage: BlueprintEntity[][]): void {
  let previousStageEntities = new LuaSet<ProjectEntity>()
  for (const [stage, entities] of ipairs(entitiesByStage)) {
    const thisStageEntities = new LuaSet<ProjectEntity>()
    const entityNumToProjectEntity = new LuaMap<number, ProjectEntity>()
    for (const entity of entities) {
      const projectEntity = importEntity(mutator, entity, stage)
      thisStageEntities.add(projectEntity)
      entityNumToProjectEntity.set(entity.entity_number, projectEntity)
    }
    importWires(mutator, entities, entityNumToProjectEntity)

    for (const entity of previousStageEntities) {
      if (!thisStageEntities.has(entity) && !entity.isPersistent()) {
        mutator.setEntityLastStage(entity, stage - 1)
      }
    }
    previousStageEntities = thisStageEntities
  }
}

function importEntity(mutator: ContentMutator, entity: BlueprintEntity, stage: StageNumber): ProjectEntity {
  const [value, unstagedValue] = normalizeBlueprintEntity(shallowCopy(entity))
  const direction = entity.direction ?? 0
  const existing = mutator.content.findCompatibleEntity(entity.name, entity.position, direction, stage)
  if (existing) {
    updateEntityAtStage(mutator, existing, value, stage)
    mutator.setEntityUnstagedValue(existing, stage, unstagedValue)
    return existing
  }

  const firstStage = isPersistentEntity(entity.name) ? 1 : stage
  const newEntity = newProjectEntity(value, entity.position, direction, firstStage)
  newEntity.setUnstagedValue(stage, unstagedValue)
  mutator.addEntity(newEntity)
  return newEntity
}

function updateEntityAtStage(
  mutator: ContentMutator,
  entity: ProjectEntity,
  value: Mutable<Entity>,
  stage: StageNumber,
): void {
  if (entity.isUndergroundBelt()) {
    assume<UndergroundBeltEntity>(value)
    // input/output cannot vary by stage
    value.type = entity.firstValue.type
  }
  mutator.adjustEntityValue(entity, stage, value)
}

function importWires(
  mutator: ContentMutator,
  entities: BlueprintEntity[],
  entityNumToProjectEntity: ReadonlyLuaMap<number, ProjectEntity>,
): void {
  for (const { wires } of entities) {
    if (!wires) continue
    for (const [fromNumber, fromId, toNumber, toId] of wires) {
      const fromEntity = entityNumToProjectEntity.get(fromNumber)
      const toEntity = entityNumToProjectEntity.get(toNumber)
      if (fromEntity && toEntity) {
        mutator.addWireConnection({ fromEntity, toEntity, fromId, toId })
      }
    }
  }
}

/** Stages without tiles are absent. */
function getTilesByStage(
  blueprintStacks: LuaItemStack[],
  platformSettings: SpacePlatformSettings | nil,
): LuaMap<StageNumber, ImportedTile[]> {
  const result = new LuaMap<StageNumber, ImportedTile[]>()
  for (const [stage, blueprintStack] of ipairs(blueprintStacks)) {
    const tiles = getBlueprintTiles(blueprintStack)
    if (tiles) {
      result.set(stage, tiles)
    } else if (stage == 1 && platformSettings) {
      result.set(stage, getStarterPackTiles(platformSettings))
    }
  }
  return result
}

function getStarterPackTiles({ starterPack }: SpacePlatformSettings): ImportedTile[] {
  const tiles = prototypes.item[starterPack.name].tiles ?? []
  return tiles.map(({ tile, position }) => ({ name: tile.name, position }))
}

function importTiles(mutator: ContentMutator, tilesByStage: LuaMap<StageNumber, ImportedTile[]>): void {
  let previousTiles = new LuaSet<ProjectTile>()
  for (const [stage, tiles] of tilesByStage) {
    const thisStageTiles = new LuaSet<ProjectTile>()
    for (const { name, position } of tiles) {
      const tile = getOrCreateTile(mutator, position)
      tile.setTileAtStage(stage, name)
      thisStageTiles.add(tile)
    }
    for (const tile of previousTiles) {
      if (!thisStageTiles.has(tile)) tile.setTileAtStage(stage, nil)
    }
    previousTiles = thisStageTiles
  }
}

function getOrCreateTile(mutator: ContentMutator, position: TilePosition): ProjectTile {
  const existing = mutator.content.tiles.get(position.x, position.y)
  if (existing) return existing
  const tile = createProjectTile()
  mutator.setTile(position, tile)
  return tile
}

function importStageSettings(project: Project, blueprintStacks: LuaItemStack[]): void {
  for (let stageIdx = 1; stageIdx <= blueprintStacks.length; stageIdx++) {
    const blueprintStack = blueprintStacks[stageIdx - 1]
    const stage = project.getStage(stageIdx)!
    if (blueprintStack.label != nil) {
      stage.getSettings().name.set(blueprintStack.label)
    }
    const stageSettings = stage.getBlueprintSettingsView()
    updateBasicBlueprintSettings(blueprintStack, stageSettings)
    const icons = blueprintStack.preview_icons
    if (icons) {
      for (const icon of icons) {
        const index = tostring(icon.index) as "1" | "2" | "3" | "4"
        stageSettings[`icon${index}`].set(icon.signal)
      }
    }
  }
}
