// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { PlayerIndex } from "factorio:runtime"
import { Colors } from "../../constants"
import { Entity } from "../../entity/Entity"
import { L_Interaction } from "../../locale"
import { ContentMutator, StageMoveResult } from "../content/ContentMutator"
import { MovableProjectEntity, ProjectEntity, StageNumber } from "../content/ProjectEntity"
import { FirstStageRecord, LastStageRecord, UndoRecord } from "../content/undo-record"
import { WorldEntityLookup } from "../content/WorldEntityLookup"
import type { ProjectId } from "../Project"
import { ProjectSettings } from "../ProjectSettings"
import { pushModItem } from "../undo/mod-items"
import { ProjectTransactions } from "../world/ProjectTransactions"
import { createIndicator, createNotification, notifyIfMoveError, notifyMovedFromStage } from "./notifications"
import { resetVehicleLocation, setVehicleLocationHere, VehicleContext } from "./vehicle-actions"
import type { WorldEdits } from "./WorldEdits"

/**
 * Changes that a player asks the mod for, with a tool or in the GUI. Changes that Factorio made to the world first are
 * handled by `WorldEdits` instead.
 *
 * Each call that takes a player is one gesture: it updates the world once, tells the player of what was refused, and
 * adds one undo item. Most methods return whether anything changed.
 */
export class PlayerEdits {
  private readonly vehicles: VehicleContext

  constructor(
    private readonly projectId: ProjectId,
    private readonly settings: ProjectSettings,
    private readonly mutator: ContentMutator,
    private readonly transactions: ProjectTransactions,
    private readonly world: WorldEntityLookup,
    worldEdits: WorldEdits,
  ) {
    this.vehicles = {
      content: mutator.content,
      mutator,
      transactions,
      world,
      addNewEntity: (entity, stage) => worldEdits.addNewEntity(entity, stage),
    }
  }

  // === Stages ===

  /** Also tells the player about each entity that is moved, or that was already there. */
  moveToStage(entities: readonly ProjectEntity[], stage: StageNumber, player: PlayerIndex): boolean {
    return this.runGesture(entities, player, (entity) => {
      const oldStage = entity.firstStage
      const [result, record] = this.mutator.setEntityFirstStage(entity, stage)
      if (result == StageMoveResult.Updated) {
        notifyMovedFromStage(entity, this.settings.getStageName(oldStage), player)
      } else if (result == StageMoveResult.NoChange) {
        createNotification(entity, player, [L_Interaction.AlreadyAtFirstStage], true)
      } else {
        notifyIfMoveError(result, entity, player)
      }
      return record
    })
  }

  bringToStage(entities: readonly ProjectEntity[], stage: StageNumber, player: PlayerIndex): boolean {
    return this.runGesture(entities, player, (entity) => {
      const oldStage = entity.firstStage
      const record = this.setFirstStage(entity, stage, player)
      if (record && oldStage < stage) createIndicator(entity, player, ">>", Colors.Blueish)
      return record
    })
  }

  /** The player is at `fromStage`. */
  sendToStage(
    entities: readonly ProjectEntity[],
    fromStage: StageNumber,
    toStage: StageNumber,
    player: PlayerIndex,
  ): boolean {
    return this.runGesture(entities, player, (entity) => this.sendToStageInGesture(entity, fromStage, toStage, player))
  }

  /** For a gesture that has an event for each entity: the caller must add the undo item. */
  sendToStageInGesture(
    entity: ProjectEntity,
    fromStage: StageNumber,
    toStage: StageNumber,
    player: PlayerIndex,
  ): FirstStageRecord | nil {
    return this.transactions.transaction(() => {
      const record = this.setFirstStage(entity, toStage, player)
      if (record && toStage < fromStage) createIndicator(entity, player, "<<", Colors.Orange)
      return record
    })
  }

  setLastStage(entities: readonly ProjectEntity[], lastStage: StageNumber | nil, player: PlayerIndex): boolean {
    return this.runGesture(entities, player, (entity): LastStageRecord | nil => {
      const [result, record] = this.mutator.setEntityLastStage(entity, lastStage)
      notifyIfMoveError(result, entity, player)
      return record
    })
  }

  // === Other tools ===

  setExcludedFromBlueprints(
    entities: readonly ProjectEntity[],
    stage: StageNumber,
    excluded: boolean,
    player: PlayerIndex,
  ): boolean {
    return this.runGesture(entities, player, (entity) =>
      this.mutator.setEntityExcludedFromBlueprints(entity, stage, excluded),
    )
  }

  /** In any stage, also if the entity is not in its first stage. */
  forceDelete(entities: readonly ProjectEntity[], player: PlayerIndex): boolean {
    return this.runGesture(entities, player, (entity) => this.mutator.deleteEntity(entity))
  }

  /** Tries again to build the entities that have an error at the stage, in all stages. */
  repair(entities: readonly ProjectEntity[], stage: StageNumber): boolean {
    const broken = entities.filter((entity) => this.world.hasErrorAt(entity, stage))
    this.transactions.transaction(() => {
      for (const entity of broken) this.transactions.markDirty(entity)
    })
    return broken.length > 0
  }

  // === Settings ===

  /** `true` means all props. */
  resetProp<T extends Entity>(entity: ProjectEntity<T>, stage: StageNumber, prop: keyof T | true): boolean {
    if (prop == true) return this.mutator.resetEntityValue(entity, stage)
    return this.mutator.resetEntityProp(entity, stage, prop)
  }

  /** `true` means all props. */
  movePropDown<T extends Entity>(entity: ProjectEntity<T>, stage: StageNumber, prop: keyof T | true): boolean {
    if (prop == true) return this.mutator.moveEntityValueDown(entity, stage) != nil
    return this.mutator.moveEntityPropDown(entity, stage, prop) != nil
  }

  // === Vehicles ===

  /** Moves the vehicle, or its whole train, back to where it is in the project. */
  resetVehicleLocation(entity: MovableProjectEntity): void {
    resetVehicleLocation(this.vehicles, entity)
  }

  /** Saves where the vehicle, or its whole train, is now. */
  setVehicleLocationHere(entity: MovableProjectEntity): void {
    setVehicleLocationHere(this.vehicles, entity)
  }

  // === Private helpers ===

  private setFirstStage(entity: ProjectEntity, stage: StageNumber, player: PlayerIndex): FirstStageRecord | nil {
    const [result, record] = this.mutator.setEntityFirstStage(entity, stage)
    notifyIfMoveError(result, entity, player)
    return record
  }

  private runGesture(
    entities: readonly ProjectEntity[],
    player: PlayerIndex,
    edit: (entity: ProjectEntity) => UndoRecord | nil,
  ): boolean {
    const records: UndoRecord[] = []
    this.transactions.transaction(() => {
      for (const entity of entities) {
        const record = edit(entity)
        if (record) records.push(record)
      }
    })
    pushModItem(this.projectId, player, records)
    return records.length > 0
  }
}
