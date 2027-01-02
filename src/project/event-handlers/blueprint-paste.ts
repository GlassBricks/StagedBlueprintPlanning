import {
  BaseItemStack,
  BlueprintEntity,
  BlueprintInsertPlan,
  LuaEntity,
  LuaItemStack,
  LuaPlayer,
  PlayerIndex,
  Tags,
} from "factorio:runtime"
import { LuaEntityInfo } from "../../entity/Entity"
import { areUpgradeableTypes } from "../../entity/prototype-info"
import { isEmpty, Mutable, ProtectedEvents } from "../../lib"
import { DelayedEvent } from "../../lib/delayed-event"
import { Pos } from "../../lib/geometry"
import { Migrations } from "../../lib/migration"
import { Stage } from "../Project"
import { tagDeletion } from "../undo/deletion-tags"

const Events = ProtectedEvents

export interface ToBeFastReplacedEntity extends LuaEntityInfo {
  readonly stage: Stage
  readonly player: PlayerIndex | nil
}

interface HeldUpgrade {
  readonly entity: LuaEntity
  readonly player: PlayerIndex | nil
}

/** Lasts from on_pre_build until the end of the tick. */
interface OngoingPaste {
  readonly stage: Stage
  readonly heldUpgrades: HeldUpgrade[]
}

interface BlueprintPasteState {
  toBeFastReplaced?: ToBeFastReplacedEntity
  ongoingPaste?: OngoingPaste
}

let pasteState: BlueprintPasteState

declare const storage: {
  blueprintPasteState: BlueprintPasteState
}

Migrations.since("2.14.0", () => {
  pasteState = storage.blueprintPasteState ??= {}
})
Migrations.to("2.15.0", () => {
  pasteState = storage.blueprintPasteState = {}
})
Events.on_load(() => {
  pasteState = storage.blueprintPasteState
})

function replaceHeldDelete(newValue: ToBeFastReplacedEntity | nil): void {
  const held = pasteState.toBeFastReplaced
  // Before the delete, which can raise events that hold another one.
  pasteState.toBeFastReplaced = newValue
  if (!held?.stage.valid) return
  const { stage, player } = held
  tagDeletion(stage.project, player, stage.getWorldEdits().onEntityDeleted(held, stage.stageNumber))
}

export function clearToBeFastReplaced(): void {
  replaceHeldDelete(nil)
}

const ClearToBeFastReplacedEvent = DelayedEvent<nil>("clearToBeFastReplaced", clearToBeFastReplaced)

/**
 * Factorio raises a fast replace as a delete and then a build. This holds the delete of `entity` until `tryFastReplace`
 * finds a matching build, or until the end of the tick.
 */
export function setToBeFastReplaced(entity: LuaEntity, stage: Stage, player: PlayerIndex | nil): void {
  const isUnderground = entity.type == "underground-belt"
  replaceHeldDelete({
    name: entity.name,
    type: entity.type,
    position: entity.position,
    direction: entity.direction,
    surface: entity.surface,
    belt_to_ground_type: isUnderground ? entity.belt_to_ground_type : nil,
    stage,
    player,
  })
  ClearToBeFastReplacedEvent(nil)
}

/**
 * Makes the held delete and this build one update, and returns true, if `entity` is an upgrade or rotation of the held
 * entity. Otherwise, such as for an underground belt over belts, the delete goes through, and the build is an add.
 */
export function tryFastReplace(entity: LuaEntity, stage: Stage, player: PlayerIndex | nil): boolean {
  const held = pasteState.toBeFastReplaced
  if (!held) return false

  if (held.stage != stage || !isFastReplaceable(held, entity)) {
    clearToBeFastReplaced()
    return false
  }
  pasteState.toBeFastReplaced = nil
  stage.getWorldEdits().onEntityPossiblyUpdated(entity, stage.stageNumber, held.direction, player)
  return true
}

function isFastReplaceable(old: LuaEntityInfo, next: LuaEntityInfo): boolean {
  return Pos.equals(old.position, next.position) && areUpgradeableTypes(old.name, next.name)
}

export function getInnerBlueprint(stack: BaseItemStack | nil): LuaItemStack | nil {
  if (!stack || !stack.valid_for_read) return nil
  const type = stack.type
  if (type == "blueprint") return stack as LuaItemStack
  if (type == "blueprint-book") {
    const active = stack.active_index
    if (!active) return nil
    const innerStack = stack.get_inventory(defines.inventory.item_main)
    if (!innerStack) return nil
    return active <= innerStack.length ? getInnerBlueprint(innerStack[active - 1]) : nil
  }
  return nil
}

/** Ends the last paste. */
export function startPaste(stage: Stage): void {
  endPaste()
  pasteState.ongoingPaste = { stage, heldUpgrades: [] }
  EndPasteEvent(nil)
}

/**
 * Factorio marks all upgrades, then connects wires, then raises on_blueprint_settings_pasted. Replacing an entity before
 * that would lose its wires and settings, so its upgrade is held until then, or until the paste ends.
 *
 * Returns false if `entity` is not being pasted over.
 */
export function tryHoldUpgrade(entity: LuaEntity, stage: Stage, player: PlayerIndex | nil): boolean {
  const { ongoingPaste } = pasteState
  if (ongoingPaste?.stage != stage) return false
  ongoingPaste.heldUpgrades.push({ entity, player })
  return true
}

export function endPaste(): void {
  const { ongoingPaste } = pasteState
  if (!ongoingPaste) return
  pasteState.ongoingPaste = nil
  const { stage, heldUpgrades } = ongoingPaste
  if (!stage.valid) return
  const worldEdits = stage.getWorldEdits()
  worldEdits.transaction(() => {
    for (const { entity, player } of heldUpgrades) {
      if (entity.valid && entity.to_be_upgraded()) {
        worldEdits.onEntityMarkedForUpgrade(entity, stage.stageNumber, player)
      }
    }
  })
}

const EndPasteEvent = DelayedEvent<nil>("endBlueprintPaste", endPaste)

// The native on_blueprint_settings_pasted / on_built_entity events deliver a blueprint entity's
// `tags` but not its `items` (item requests). To recover item requests during a paste, stamp them
// into a tag in on_pre_build (so the engine carries them through to the events), then strip the tag
// again next tick so the player's blueprint is left unchanged.
const StagePasteItemsTag = "bp100Items"

export function onPreBlueprintPasteNative(player: LuaPlayer, stage: Stage | nil): void {
  if (!stage) return
  if (stampBlueprintItemTags(player.cursor_stack)) {
    RevertPasteItemTagsEvent(player.index)
  }
}

function stampBlueprintItemTags(stack: LuaItemStack | nil): boolean {
  const blueprint = getInnerBlueprint(stack)
  if (!blueprint || !blueprintHasEntities(blueprint)) return false
  const entities = blueprint.get_blueprint_entities()
  if (!entities) return false
  let modified = false
  for (const entity of entities as Mutable<BlueprintEntity>[]) {
    const items = entity.items
    if (items) {
      const tags = entity.tags ?? (entity.tags = {})
      tags[StagePasteItemsTag] = items
      modified = true
    }
  }
  if (modified) blueprint.set_blueprint_entities(entities)
  return modified
}

function revertBlueprintItemTags(stack: LuaItemStack | nil): void {
  const blueprint = getInnerBlueprint(stack)
  if (!blueprint) return
  const entities = blueprint.get_blueprint_entities()
  if (!entities) return
  let modified = false
  for (const entity of entities as Mutable<BlueprintEntity>[]) {
    const tags = entity.tags
    if (tags && tags[StagePasteItemsTag] != nil) {
      tags[StagePasteItemsTag] = nil!
      if (isEmpty(tags)) entity.tags = nil
      modified = true
    }
  }
  if (modified) blueprint.set_blueprint_entities(entities)
}

export const RevertPasteItemTagsEvent = DelayedEvent<PlayerIndex>("revertPasteItemTags", (playerIndex) => {
  const player = game.get_player(playerIndex)
  if (player) revertBlueprintItemTags(player.cursor_stack)
})

export function getPasteItemRequests(tags: Tags | nil): BlueprintInsertPlan[] | nil {
  return tags?.[StagePasteItemsTag] as BlueprintInsertPlan[] | nil
}

function blueprintHasEntities(stack: LuaItemStack): boolean {
  return (
    stack.valid_for_read && stack.is_blueprint && stack.is_blueprint_setup() && stack.get_blueprint_entity_count() > 0
  )
}

export function _resetBlueprintPasteState(): void {
  for (const [k] of pairs(pasteState)) {
    pasteState[k] = nil!
  }
}

export function _assertBlueprintPasteInValidState(): void {
  endPaste()
  for (const [k, v] of pairs(pasteState)) {
    pasteState[k] = nil!
    assert(!v, `${k} was not cleaned up`)
  }
}
