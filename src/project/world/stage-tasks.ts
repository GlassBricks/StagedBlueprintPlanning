// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LocalisedString } from "factorio:runtime"
import { RegisterClass } from "../../lib"
import { EnumeratedItemsTask } from "../../lib/task"
import { L_GuiTasks } from "../../locale"
import type { Project, Stage } from "../Project"
import { getStageAtSurface } from "../project-refs"
import type { ProjectSettings } from "../ProjectSettings"
import type { SurfaceProvider } from "./EntityHighlights"

// These hold stages, not stage numbers, as stages can be inserted or deleted while they run.

@RegisterClass("RebuildAllStagesTask")
export class RebuildAllStagesTask extends EnumeratedItemsTask<Stage> {
  constructor(settings: ProjectSettings, surfaces: SurfaceProvider) {
    super(getStages(settings, surfaces))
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
  private readonly project: Project

  constructor(settings: ProjectSettings, surfaces: SurfaceProvider) {
    const stages = getStages(settings, surfaces)
    super(["readWorld", ...stages])
    this.project = stages[0].project
  }
  override getTitle(): LocalisedString {
    return [L_GuiTasks.ResyncWithWorld]
  }
  protected override doTask(step: "readWorld" | Stage): void {
    if (step != "readWorld") rebuildIfValid(step)
    else if (this.project.valid) this.project.getActions().readWorld()
  }
  protected override getTitleForTask(step: "readWorld" | Stage): LocalisedString {
    return step == "readWorld" ? [L_GuiTasks.ReadingWorld] : getRebuildTitle(step)
  }
}

function getStages(settings: ProjectSettings, surfaces: SurfaceProvider): Stage[] {
  const stages: Stage[] = []
  for (const i of $range(1, settings.stageCount())) stages.push(getStageAtSurface(surfaces.getSurface(i)!.index)!)
  return stages
}

function rebuildIfValid(stage: Stage): void {
  if (stage.valid) stage.project.getWorldPresentation().rebuildStage(stage.stageNumber)
}

function getRebuildTitle(stage: Stage): LocalisedString {
  return stage.valid ? [L_GuiTasks.RebuildingStage, stage.getSettings().name.get()] : nil
}
