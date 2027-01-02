// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LocalisedString } from "factorio:runtime"
import { getPrototypeInfo } from "../entity/prototype-info"
import { unregisterEntitiesOnSurface } from "../entity/registration"
import { RegisterClass } from "../lib"
import { EnumeratedItemsTask, submitTask } from "../lib/task"
import { L_GuiTasks } from "../locale"
import { saveWiresOfAllStages } from "./actions/save-wires"
import { isWorldEntityProjectEntity } from "./content/ProjectEntity"
import type { Project, Stage } from "./Project"
import { getProjectServices } from "./project-services"
import { prepareArea } from "./world/surfaces"

/** Makes the stage's whole surface again from the content. */
export function rebuildStage({ project, stageNumber }: Stage): void {
  const { mutator, worldPresentation } = getProjectServices(project)
  worldPresentation.resetStage(stageNumber)
  mutator.transaction(() => {
    for (const entity of project.content.allEntities()) mutator.markDirty(entity, stageNumber)
  })
}

/**
 * Reads the entities and wires of all stages before updating the world, as an update in one stage would also overwrite
 * later stages and wires that are not read yet.
 */
export function readWorld(project: Project): void {
  const { worldEdits, mutator, worldPresentation } = getProjectServices(project)
  mutator.transaction(() => {
    for (const stage of project.getAllStages()) {
      for (const entity of stage.getSurface().find_entities()) {
        if (isWorldEntityProjectEntity(entity)) worldEdits.readEntity(entity, stage.stageNumber)
      }
    }
    for (const entity of project.content.allEntities()) {
      saveWiresOfAllStages(mutator, entity, project.settings, worldPresentation)
    }
  })
}

/** Adds the tiles that are in the world. Does not remove any. */
export function readTiles(project: Project): void {
  const { worldEdits, mutator } = getProjectServices(project)
  const area = project.content.computeBoundingBox()
  const name = Object.keys(getPrototypeInfo().blueprintableTiles)
  mutator.transaction(() => {
    for (const stage of project.getAllStages()) {
      worldEdits.setTilesAtStage(stage.getSurface().find_tiles_filtered({ area, name }), stage.stageNumber)
    }
  })
}

export function onSurfaceCleared(stage: Stage): void {
  const { content } = stage.project
  const { mutator } = getProjectServices(stage.project)
  const surface = stage.getSurface()
  unregisterEntitiesOnSurface(surface.index)
  // First, as entities can only be built in generated chunks.
  const area = content.computeBoundingBox()
  if (area) prepareArea(surface, area)
  mutator.transaction(() => {
    for (const entity of content.allEntities()) mutator.markDirty(entity, stage.stageNumber)
  })
}

export function setAllEntitiesDisabled(stage: Stage, disabled: boolean): void {
  for (const entity of stage.getSurface().find_entities()) entity.disabled_by_script = disabled
}

// === Tasks ===

export function rebuildAllStages(project: Project): void {
  submitTask(new RebuildAllStagesTask(project))
}

export function resyncWithWorld(project: Project): void {
  submitTask(new ResyncWithWorldTask(project))
}

// These hold stages, not stage numbers, as stages can be inserted or deleted while they run.

@RegisterClass("RebuildAllStagesTask")
export class RebuildAllStagesTask extends EnumeratedItemsTask<Stage> {
  constructor(project: Project) {
    super([...project.getAllStages()])
  }
  override getTitle(): LocalisedString {
    return [L_GuiTasks.RebuildAllStages]
  }
  protected override doTask(stage: Stage): void {
    rebuildIfValid(stage)
  }
  protected override getTitleForTask(stage: Stage): LocalisedString {
    return getRebuildTitle(stage)
  }
}

@RegisterClass("ResyncWithWorldTask")
export class ResyncWithWorldTask extends EnumeratedItemsTask<"readWorld" | Stage> {
  constructor(private readonly project: Project) {
    super(["readWorld", ...project.getAllStages()])
  }
  override getTitle(): LocalisedString {
    return [L_GuiTasks.ResyncWithWorld]
  }
  protected override doTask(step: "readWorld" | Stage): void {
    if (step != "readWorld") rebuildIfValid(step)
    else if (this.project.valid) readWorld(this.project)
  }
  protected override getTitleForTask(step: "readWorld" | Stage): LocalisedString {
    return step == "readWorld" ? [L_GuiTasks.ReadingWorld] : getRebuildTitle(step)
  }
}

function rebuildIfValid(stage: Stage): void {
  if (stage.valid) rebuildStage(stage)
}

function getRebuildTitle(stage: Stage): LocalisedString {
  return stage.valid ? [L_GuiTasks.RebuildingStage, stage.getSettings().name.get()] : nil
}
