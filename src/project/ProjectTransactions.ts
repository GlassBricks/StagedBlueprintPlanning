// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, MapPosition } from "factorio:runtime"
import { ContentObserver } from "../entity/ProjectContent"
import { ProjectEntity, StageNumber } from "../entity/ProjectEntity"
import { DeleteRecord } from "../entity/undo-record"
import { globalEvent, RegisterClass } from "../lib"

/** What changed about one entity. A deleted entity also has one, and is then not in the content. */
export interface PendingUpdate {
  added?: true
  /** Save the wires that Factorio connects to the entity by itself. They are removed otherwise. */
  adoptWires?: true
  deletion?: DeleteRecord
  minChangedStage?: StageNumber
  lastStageChanged?: true
  /** From before the first change. Nil also means no last stage. */
  oldLastStage?: StageNumber
  wiresChanged?: true
  marks?: LuaMap<StageNumber, StageMark>
}

/** What the content does not know about the world entity at one stage. */
export type StageMark = "dirty" | "missing" | "rebuild"

const markStrength: Readonly<Record<StageMark, number>> = { dirty: 1, missing: 2, rebuild: 3 }

export interface WorldUpdater {
  /** Records the association now. Returns whether it changed. */
  adopt(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity): boolean
  onFlush(updates: ReadonlyLuaMap<ProjectEntity, PendingUpdate>): void
  onStageDiscarded: ContentObserver["onStageDiscarded"]
}

/** Raised after the world was brought up to date. */
export const WorldUpdatedEvent = globalEvent<[updates: ReadonlyLuaMap<ProjectEntity, PendingUpdate>]>()

/** Gathers content changes, and brings the world up to date once per transaction. */
@RegisterClass("ProjectTransactions")
export class ProjectTransactions implements ContentObserver {
  private depth = 0
  private pending = new LuaMap<ProjectEntity, PendingUpdate>()

  constructor(private readonly world: WorldUpdater) {}

  /**
   * Changes made in `fn` reach the world together, when the outermost transaction ends. If `fn` raises an error, the
   * changes made so far still do, as they are not rolled back.
   */
  transaction<T>(fn: () => T): T {
    this.depth++
    try {
      return fn()
    } finally {
      this.depth--
      this.flushIfOutside()
    }
  }

  private flush(): void {
    const { pending } = this
    if (pending.isEmpty()) return
    // Replaced first, as updating the world can raise events that lead to more changes.
    this.pending = new LuaMap()
    this.world.onFlush(pending)
    WorldUpdatedEvent.raise(pending)
  }

  /**
   * Makes `luaEntity` the entity's world entity at `stage` now, and marks that stage if it was not already. So to use
   * the settings of `luaEntity`, do that in the same transaction, before they are overwritten.
   */
  adopt(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity): void {
    if (this.world.adopt(entity, stage, luaEntity)) this.markDirty(entity, stage)
  }

  /** For an entity that the player built: saves the wires that Factorio connects to it by itself, in any stage. */
  adoptWires(entity: ProjectEntity): void {
    this.getUpdate(entity).adoptWires = true
    this.flushIfOutside()
  }

  /** For when the world may not match the content. Without a stage: every stage. */
  markDirty(entity: ProjectEntity, stage?: StageNumber): void {
    if (stage != nil) this.mark(entity, stage, "dirty")
    else this.onEntityChanged(entity, 1)
  }

  /** For when the world entity must be made again: it is about to be removed, or must move, which an update can't do. */
  markForRebuild(entity: ProjectEntity, stage: StageNumber): void {
    this.mark(entity, stage, "rebuild")
  }

  /** For when the world entity is gone, and should stay gone. */
  markMissing(entity: ProjectEntity, stage: StageNumber): void {
    this.mark(entity, stage, "missing")
  }

  private mark(entity: ProjectEntity, stage: StageNumber, mark: StageMark): void {
    const marks = (this.getUpdate(entity).marks ??= new LuaMap())
    const existing = marks.get(stage)
    if (!existing || markStrength[mark] > markStrength[existing]) marks.set(stage, mark)
    this.flushIfOutside()
  }

  private flushIfOutside(): void {
    if (this.depth == 0) this.flush()
  }

  private getUpdate(entity: ProjectEntity): PendingUpdate {
    let update = this.pending.get(entity)
    if (!update) {
      update = {}
      this.pending.set(entity, update)
    }
    return update
  }

  // === ContentObserver ===

  onEntityAdded(entity: ProjectEntity): void {
    this.getUpdate(entity).added = true
    this.flushIfOutside()
  }

  onEntityDeleted(entity: ProjectEntity, record: DeleteRecord): void {
    const update = this.getUpdate(entity)
    update.deletion = record
    // Deleting removes its wires, which matters if it is put back in the same transaction.
    update.wiresChanged = true
    this.flushIfOutside()
  }

  onEntityChanged(entity: ProjectEntity, fromStage: StageNumber): void {
    const update = this.getUpdate(entity)
    update.minChangedStage = math.min(update.minChangedStage ?? fromStage, fromStage)
    this.flushIfOutside()
  }

  onEntityLastStageChanged(entity: ProjectEntity, oldLastStage: StageNumber | nil): void {
    const update = this.getUpdate(entity)
    if (!update.lastStageChanged) {
      update.lastStageChanged = true
      update.oldLastStage = oldLastStage
    }
    this.flushIfOutside()
  }

  onWiresChanged(entity: ProjectEntity): void {
    this.getUpdate(entity).wiresChanged = true
    this.flushIfOutside()
  }

  onStageDiscarded(
    stageNumber: StageNumber,
    deleted: ProjectEntity[],
    updated: ProjectEntity[],
    updatedTiles: MapPosition[],
  ): void {
    // The stage numbers gathered so far would be from before the discard.
    assert(this.depth == 0, "Cannot discard a stage inside a transaction")
    this.world.onStageDiscarded(stageNumber, deleted, updated, updatedTiles)
  }
}
