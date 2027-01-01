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
import { isWorldEntityProjectEntity } from "../../entity/ProjectEntity"
import { getCompatibleNames } from "../../entity/prototype-info"
import type { Project, Stage } from "../Project"
import { getStageAtSurface } from "../project-refs"

interface EntityToRead {
  readonly entity: LuaEntity
  readonly stage: Stage
  readonly what: "wires" | "settings"
}

type EntitiesByProject = LuaMap<Project, EntityToRead[]>

/** Reads what an undo or a redo changed in the world, for the actions that Factorio raises no other event for. */
export function rereadUndone(actions: readonly UndoRedoAction[], player: PlayerIndex): void {
  const byProject: EntitiesByProject = new LuaMap()
  for (const action of actions) addChangedEntities(byProject, action)

  for (const [project, entities] of byProject) {
    // One transaction, as updating the world would revert what is not read yet.
    project.getActions().transactions.transaction(() => {
      for (const { entity, stage, what } of entities) {
        // Reading another one can replace this one.
        if (!entity.valid) continue
        if (what == "wires") project.getActions().onWiresPossiblyUpdated(entity, stage.stageNumber, player)
        else project.getActions().onEntityPossiblyUpdated(entity, stage.stageNumber, nil, player)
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
