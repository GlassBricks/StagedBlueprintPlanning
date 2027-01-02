// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import {
  BlueprintEntity,
  CopyEntitySettingsUndoRedoAction,
  LuaEntity,
  PlayerIndex,
  SurfaceIndex,
  UndoRedoAction,
  UpgradedModulesUndoRedoAction,
  WireAddedUndoRedoAction,
  WireRemovedUndoRedoAction,
} from "factorio:runtime"
import { getCompatibleNames } from "../../entity/prototype-info"
import { isWorldEntityProjectEntity } from "../content/ProjectEntity"
import { UndoRecord } from "../content/undo-record"
import { getStageAtSurface, Project, Stage } from "../Project"
import { getProjectServices } from "../project-services"

/** Undoes what it can. */
export function applyUndoRecords(project: Project, records: readonly UndoRecord[]): void {
  const { mutator } = getProjectServices(project)
  mutator.transaction(() => {
    for (const i of $range(records.length, 1, -1)) mutator.undo(records[i - 1])
  })
}

interface EntityToRead {
  readonly entity: LuaEntity
  readonly stage: Stage
  readonly what: "wires" | "settings"
}

type EntitiesByProject = LuaMap<Project, EntityToRead[]>

/** Reads what an undo or a redo changed in the world, for the actions that Factorio raises no other event for. */
export function applyFromFactorioUndoAction(actions: readonly UndoRedoAction[], player: PlayerIndex): void {
  const byProject: EntitiesByProject = new LuaMap()
  for (const action of actions) addChangedEntities(byProject, action)

  for (const [project, entities] of byProject) {
    // One transaction, as updating the world would revert what is not read yet.
    project.getWorldEdits().transaction(() => {
      for (const { entity, stage, what } of entities) {
        // Reading another one can replace this one.
        if (!entity.valid) continue
        if (what == "wires") project.getWorldEdits().onWiresPossiblyUpdated(entity, stage.stageNumber, player)
        else project.getWorldEdits().onEntityPossiblyUpdated(entity, stage.stageNumber, nil, player)
      }
    })
  }
}

/** The entities and surfaces are absent if the action is no longer valid. */
type WireAction = Partial<WireAddedUndoRedoAction | WireRemovedUndoRedoAction>
type SettingsAction = Partial<CopyEntitySettingsUndoRedoAction | UpgradedModulesUndoRedoAction>

function addChangedEntities(byProject: EntitiesByProject, action: UndoRedoAction): void {
  const { type } = action
  if (type == "wire-added" || type == "wire-removed") {
    const { a, b } = action as WireAction
    addIfFound(byProject, a?.entity, a?.surface_index, "wires")
    addIfFound(byProject, b?.entity, b?.surface_index, "wires")
  } else if (type == "copy-entity-settings" || type == "upgraded-modules") {
    const { target, surface_index } = action as SettingsAction
    addIfFound(byProject, target, surface_index, "settings")
  }
}

function addIfFound(
  byProject: EntitiesByProject,
  target: BlueprintEntity | nil,
  surfaceIndex: SurfaceIndex | nil,
  what: EntityToRead["what"],
): void {
  const stage = surfaceIndex && getStageAtSurface(surfaceIndex)
  if (!target || !stage) return
  const entity = stage.getSurface().find_entities_filtered({
    name: getCompatibleNames(target.name),
    position: target.position,
    limit: 1,
  })[0]
  if (!entity || !isWorldEntityProjectEntity(entity)) return

  const toRead: EntityToRead = { entity, stage, what }
  const entities = byProject.get(stage.project)
  if (entities) entities.push(toRead)
  else byProject.set(stage.project, [toRead])
}
