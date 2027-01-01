// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LocalisedString } from "factorio:runtime"
import { RegisterClass } from "../../lib"
import { EnumeratedItemsTask, submitTask } from "../../lib/task"
import { L_GuiTasks } from "../../locale"
import type { Project, Stage } from "../Project"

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
    else if (this.project.valid) this.project.getActions().readWorld()
  }
  protected override getTitleForTask(step: "readWorld" | Stage): LocalisedString {
    return step == "readWorld" ? [L_GuiTasks.ReadingWorld] : getRebuildTitle(step)
  }
}

function rebuildIfValid(stage: Stage): void {
  if (stage.valid) stage.project.getWorldPresentation().rebuildStage(stage.stageNumber)
}

function getRebuildTitle(stage: Stage): LocalisedString {
  return stage.valid ? [L_GuiTasks.RebuildingStage, stage.getSettings().name.get()] : nil
}
