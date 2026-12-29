// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import type { EntityId, ProjectEntity } from "./ProjectEntity"

interface BaseRecord {
  /** Stamped by the content, and checked by `undo`. */
  readonly epoch: number
}

export interface DeleteRecord extends BaseRecord {
  readonly kind: "delete"
  readonly entity: ProjectEntity
  readonly wires: readonly SavedWire[]
}

export type SavedWire = readonly [
  thisConnector: defines.wire_connector_id,
  otherId: EntityId,
  otherConnector: defines.wire_connector_id,
]
