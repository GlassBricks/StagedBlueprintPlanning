// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { UndoRecord } from "../content/undo-record"
import type { Project } from "../Project"
import { getProjectServices } from "../project-services"

/** Undoes what it can. */
export function undoRecords(project: Project, records: readonly UndoRecord[]): void {
  const { mutator, transactions } = getProjectServices(project)
  transactions.transaction(() => {
    for (const i of $range(records.length, 1, -1)) mutator.undo(records[i - 1])
  })
}
