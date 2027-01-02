// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { Position } from "../../lib/geometry"
import { InternalProjectContent } from "./ProjectContent"
import { StageNumber } from "./ProjectEntity"
import { findWireConnection, ProjectWireConnection } from "./wire-connection"

/**
 * Takes into the content what Factorio did by itself during a flush. This is all that updating the world can change.
 *
 * Notifies nobody: the same flush must then update the other stages too.
 */
export class ContentWriteBack {
  constructor(private readonly content: InternalProjectContent) {}

  /** Skips wires that the content already has, or with an end that is not in the content. */
  adoptWires(wires: readonly ProjectWireConnection[]): void {
    for (const wire of wires) {
      const { fromEntity, fromId, toEntity, toId } = wire
      if (!this.content.hasEntity(fromEntity) || !this.content.hasEntity(toEntity)) continue
      if (findWireConnection(fromEntity, fromId, toEntity, toId)) continue
      fromEntity._asMut().addOneWayWireConnection(wire)
      toEntity._asMut().addOneWayWireConnection(wire)
    }
  }

  /** For when an entity blocks the tile that the content has. */
  adoptTile(position: Position, stage: StageNumber, actualTile: string): void {
    this.content.setTileAtStage(position, stage, actualTile)
  }
}
