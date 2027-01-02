// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity } from "factorio:runtime"
import { globalEvent, isEmpty } from "../../lib"
import { Position } from "../../lib/geometry"
import { ContentMutator } from "../content/ContentMutator"
import { ContentWriteBack } from "../content/ContentWriteBack"
import { newMap2d, ReadonlyMap2D } from "../content/map2d"
import { InternalProjectContent } from "../content/ProjectContent"
import { ProjectEntity, StageNumber } from "../content/ProjectEntity"
import { DeleteRecord, UndoRecord } from "../content/undo-record"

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

/** What the content does not know about the world entity at one stage. A greater mark replaces a lesser one. */
export const enum StageMark {
  Dirty = 1,
  Missing = 2,
  Rebuild = 3,
}

/** What changed since the last flush. */
export interface PendingChanges {
  readonly entities: ReadonlyLuaMap<ProjectEntity, PendingUpdate>
  /** The first changed stage, by position. */
  readonly tiles: ReadonlyMap2D<StageNumber>
}

export interface WorldUpdater {
  /** Records the association now. Returns whether it changed. */
  adopt(entity: ProjectEntity, stage: StageNumber, luaEntity: LuaEntity): boolean
  onFlush(changes: PendingChanges, writeBack: ContentWriteBack): void
}

/** Raised after the world was brought up to date. */
export const worldUpdated = globalEvent<[updates: ReadonlyLuaMap<ProjectEntity, PendingUpdate>]>("worldUpdated")

/** Changes a project's content by its rules, and brings the world up to date once per transaction. */
export class ProjectMutator extends ContentMutator {
  private readonly writeBack: ContentWriteBack
  private depth = 0
  private pendingEntities = new LuaMap<ProjectEntity, PendingUpdate>()
  private pendingTiles = newMap2d<StageNumber>()

  constructor(
    content: InternalProjectContent,
    private readonly world: WorldUpdater,
  ) {
    super(content)
    this.writeBack = new ContentWriteBack(content)
  }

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

  /** For before the stages change, as the stage numbers gathered so far would then be wrong. */
  assertNoneOpen(): void {
    assert(this.depth == 0, "Cannot change the stages inside a transaction")
  }

  override undo(record: UndoRecord): boolean {
    return this.transaction(() => super.undo(record))
  }

  /** The stage must already be gone from the world, as the world is updated with the new stage numbers. */
  override discardStage(stageNumber: StageNumber): void {
    this.transaction(() => super.discardStage(stageNumber))
  }

  private flush(): void {
    const { pendingEntities: entities, pendingTiles: tiles } = this
    if (entities.isEmpty() && isEmpty(tiles)) return
    // Replaced first, as updating the world can raise events that lead to more changes.
    this.pendingEntities = new LuaMap()
    this.pendingTiles = newMap2d()
    this.world.onFlush({ entities, tiles }, this.writeBack)
    worldUpdated.raise(entities)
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
    if (stage != nil) this.mark(entity, stage, StageMark.Dirty)
    else this.onEntityChanged(entity, 1)
  }

  /** For when the world entity must be made again: it is about to be removed, or must move, which an update can't do. */
  markForRebuild(entity: ProjectEntity, stage: StageNumber): void {
    this.mark(entity, stage, StageMark.Rebuild)
  }

  /** For when the world entity is gone, and should stay gone. */
  markMissing(entity: ProjectEntity, stage: StageNumber): void {
    this.mark(entity, stage, StageMark.Missing)
  }

  private mark(entity: ProjectEntity, stage: StageNumber, mark: StageMark): void {
    const marks = (this.getUpdate(entity).marks ??= new LuaMap())
    const existing = marks.get(stage)
    if (!existing || mark > existing) marks.set(stage, mark)
    this.flushIfOutside()
  }

  private flushIfOutside(): void {
    if (this.depth == 0) this.flush()
  }

  private getUpdate(entity: ProjectEntity): PendingUpdate {
    let update = this.pendingEntities.get(entity)
    if (!update) {
      update = {}
      this.pendingEntities.set(entity, update)
    }
    return update
  }

  // === Notifications ===

  protected override onEntityAdded(entity: ProjectEntity): void {
    this.getUpdate(entity).added = true
    this.flushIfOutside()
  }

  protected override onEntityDeleted(entity: ProjectEntity, record: DeleteRecord): void {
    const update = this.getUpdate(entity)
    update.deletion = record
    // Deleting removes its wires, which matters if it is put back in the same transaction.
    update.wiresChanged = true
    this.flushIfOutside()
  }

  protected override onEntityChanged(entity: ProjectEntity, fromStage: StageNumber): void {
    const update = this.getUpdate(entity)
    update.minChangedStage = math.min(update.minChangedStage ?? fromStage, fromStage)
    this.flushIfOutside()
  }

  protected override onEntityLastStageChanged(entity: ProjectEntity, oldLastStage: StageNumber | nil): void {
    const update = this.getUpdate(entity)
    if (!update.lastStageChanged) {
      update.lastStageChanged = true
      update.oldLastStage = oldLastStage
    }
    this.flushIfOutside()
  }

  protected override onWiresChanged(entity: ProjectEntity): void {
    this.getUpdate(entity).wiresChanged = true
    this.flushIfOutside()
  }

  protected override onTileChanged({ x, y }: Position, fromStage: StageNumber): void {
    this.pendingTiles.set(x, y, math.min(this.pendingTiles.get(x, y) ?? fromStage, fromStage))
    this.flushIfOutside()
  }
}
