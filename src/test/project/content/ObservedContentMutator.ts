// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { Position } from "../../../lib/geometry"
import { ContentMutator } from "../../../project/content/ContentMutator"
import { InternalProjectContent } from "../../../project/content/ProjectContent"
import { ProjectEntity, StageNumber } from "../../../project/content/ProjectEntity"
import { DeleteRecord } from "../../../project/content/undo-record"

export interface ContentObserver {
  onEntityAdded(entity: ProjectEntity): void
  onEntityDeleted(entity: ProjectEntity, record: DeleteRecord): void
  onEntityChanged(entity: ProjectEntity, fromStage: StageNumber): void
  onEntityLastStageChanged(entity: ProjectEntity, oldLastStage: StageNumber | nil): void
  onWiresChanged(entity: ProjectEntity): void
  onTileChanged(position: Position, fromStage: StageNumber): void
}

/** Passes the notifications that subclasses get on to an observer. */
export class ObservedContentMutator extends ContentMutator {
  constructor(
    content: InternalProjectContent,
    private readonly observer: ContentObserver,
  ) {
    super(content)
  }

  protected override onEntityAdded(entity: ProjectEntity): void {
    this.observer.onEntityAdded(entity)
  }
  protected override onEntityDeleted(entity: ProjectEntity, record: DeleteRecord): void {
    this.observer.onEntityDeleted(entity, record)
  }
  protected override onEntityChanged(entity: ProjectEntity, fromStage: StageNumber): void {
    this.observer.onEntityChanged(entity, fromStage)
  }
  protected override onEntityLastStageChanged(entity: ProjectEntity, oldLastStage: StageNumber | nil): void {
    this.observer.onEntityLastStageChanged(entity, oldLastStage)
  }
  protected override onWiresChanged(entity: ProjectEntity): void {
    this.observer.onWiresChanged(entity)
  }
  protected override onTileChanged(position: Position, fromStage: StageNumber): void {
    this.observer.onTileChanged(position, fromStage)
  }
}
