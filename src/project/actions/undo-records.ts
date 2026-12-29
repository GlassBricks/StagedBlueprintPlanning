import { PlayerIndex } from "factorio:runtime"
import { UndoRecord } from "../../entity/undo-record"
import type { Project } from "../Project"
import type { ProjectActions } from "./ProjectActions"
import { UndoHandler } from "./undo"

export declare const enum EntityUpdateResult {
  Updated = "updated",
  NoChange = "no-change",
  CannotRotate = "cannot-rotate",
  CannotUpgradeChangedPair = "cannot-upgrade-changed-pair",
}

export declare const enum WireUpdateResult {
  Updated = "updated",
  NoChange = "no-change",
}

interface RecordsUndoData {
  readonly actions: ProjectActions
  readonly records: readonly UndoRecord[]
}

const undoRecords = UndoHandler<RecordsUndoData>("records", (_, { actions, records }) => {
  actions.onGestureUndone(records)
})

/** Does nothing if there are no records. */
export function pushModItem(
  project: Project,
  playerIndex: PlayerIndex,
  records: readonly UndoRecord[],
  afterEvent?: boolean,
): void {
  const player = game.get_player(playerIndex)
  if (!player || records.length == 0) return
  const data = { actions: project.actions, records }
  if (afterEvent) undoRecords.registerLater(player, data)
  else undoRecords.register(player, data)
}
