// Copyright (c) 2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import {
  CustomEventId,
  LocalisedString,
  LuaInventory,
  LuaItemStack,
  LuaPlayer,
  PlayerIndex,
  UnitNumber,
} from "factorio:runtime"
import { Prototypes } from "../constants"
import { StagedBlueprintSetupEvent } from "../declarations/bp100-events"
import { UnstagedEntityProps } from "../entity/Entity"
import { isEmpty, RegisterClass } from "../lib"
import { BBox } from "../lib/geometry"
import { EnumeratedItemsTask, runEntireTask, submitTask } from "../lib/task"
import { L_GuiBlueprintBookTask, L_GuiProjectSettings } from "../locale"
import { ProjectEntity, StageNumber } from "../project/content/ProjectEntity"
import { Project, Stage } from "../project/Project"
import { showBlueprintString } from "../ui/blueprint-string"
import { getCurrentValues } from "../utils/properties-obj"
import {
  BlueprintTakeSettings,
  getDefaultBlueprintSettings,
  OverrideableBlueprintSettings,
  StageBlueprintSettings,
} from "./blueprint-settings"
import { getReferencedStage } from "./stage-reference"
import { BlueprintTakeResult, takeSingleBlueprint } from "./take-single-blueprint"
import max = math.max

export const onPlayerSetupBlueprint = prototypes.custom_event[Prototypes.OnPlayerSetupBlueprint]
  .event_id as CustomEventId<StagedBlueprintSetupEvent>

class Ref<T extends AnyNotNil> {
  private value?: T
  set(value: T) {
    assert(!this.value, "value already set")
    this.value = value
  }

  get(): T {
    return assert(this.value, "value not set")[0]
  }
}

interface ProjectBlueprintPlan {
  project: Project
  /** When the task was made. */
  stages?: readonly Stage[]
  playerIndex?: PlayerIndex
  stagePlans: LuaMap<StageNumber, StageBlueprintPlan>

  excludeFromFutureBlueprintStages: LuaSet<StageNumber>
  stagesWithExcludedEntities?: LuaSet<StageNumber>

  firstStageEntities?: Ref<LuaMap<StageNumber, LuaSet<ProjectEntity>>>
  changedEntities?: Ref<LuaMap<StageNumber, LuaSet<ProjectEntity>>>
}

interface StageBlueprintPlan {
  stage: Stage

  projectPlan: ProjectBlueprintPlan

  stack: LuaItemStack | nil
  additionalBpStacks?: LuaItemStack[]

  bbox: BBox
  overridableSettings: OverrideableBlueprintSettings
  stageSettings: StageBlueprintSettings

  result: BlueprintTakeResult | nil

  unitNumberFilter?: LuaSet<UnitNumber> | nil
  additionalSettings?: LuaMap<UnitNumber, UnstagedEntityProps> | nil
}

function getCurrentOverridableBpSettings(stage: Stage): OverrideableBlueprintSettings {
  return getCurrentValues(stage.getBlueprintSettingsView())
}

function getCurrentBpStageSettings(stage: Stage): StageBlueprintSettings {
  return getCurrentValues(stage.getSettings().stageBlueprintSettings)
}

interface BlueprintStep {
  run(): void
  title(): LocalisedString
}

class ComputeChangedEntitiesStep implements BlueprintStep {
  constructor(readonly projectPlan: ProjectBlueprintPlan) {}

  run(): void {
    const project = this.projectPlan.project
    const changedEntities = new LuaMap<StageNumber, LuaSet<ProjectEntity>>()
    const firstStageEntities = new LuaMap<StageNumber, LuaSet<ProjectEntity>>()
    for (const i of $range(1, project.settings.stageCount())) {
      changedEntities.set(i, new LuaSet())
      firstStageEntities.set(i, new LuaSet())
    }
    const content = project.content
    for (const entity of content.allEntities()) {
      const firstStageMap = firstStageEntities.get(entity.firstStage)!
      firstStageMap.add(entity)

      const wireConnections = entity.wireConnections
      if (wireConnections) {
        for (const [otherEntity] of wireConnections) {
          firstStageMap.add(otherEntity)
        }
      }

      const diffs = entity.stageDiffs
      if (diffs) {
        for (const [stage] of pairs(diffs)) {
          changedEntities.get(stage)!.add(entity)
        }
      }

      const unstagedValues = entity.getPropertyAllStages("unstagedValue")
      if (unstagedValues) {
        for (const [stage] of pairs(unstagedValues)) {
          changedEntities.get(stage)!.add(entity)
        }
      }
    }

    this.projectPlan.changedEntities!.set(changedEntities)
    this.projectPlan.firstStageEntities!.set(firstStageEntities)
  }

  title(): LocalisedString {
    return [
      L_GuiBlueprintBookTask.PreparingProject,
      this.projectPlan.project.settings.displayName(this.projectPlan.project.id).get(),
    ]
  }
}

class ComputeUnitNumberFilterStep implements BlueprintStep {
  constructor(
    readonly projectPlan: ProjectBlueprintPlan,
    readonly stagePlan: StageBlueprintPlan,
    readonly stageLimit: number | nil,
  ) {}

  run(): void {
    const stageNumber = this.stagePlan.stage.stageNumber
    const stageLimit = this.stageLimit ?? Infinity
    const minStage = max(1, stageNumber - stageLimit + 1)
    const maxStage = stageNumber

    const changedEntities = this.projectPlan.changedEntities!.get()
    const firstStageEntities = this.projectPlan.firstStageEntities!.get()

    const wp = this.projectPlan.project.getWorldPresentation()
    const result = new LuaSet<UnitNumber>()
    for (const stage of $range(minStage, maxStage)) {
      for (const entity of changedEntities.get(stage)!) {
        if (entity.isExcludedFromBlueprints(stageNumber)) continue
        const luaEntity = wp.getWorldOrPreviewEntity(entity, stageNumber)
        if (!luaEntity) continue
        const unitNumber = luaEntity.unit_number
        if (unitNumber) result.add(unitNumber)
      }
      if (stage == stageNumber || !this.projectPlan.excludeFromFutureBlueprintStages.has(stage)) {
        for (const entity of firstStageEntities.get(stage)!) {
          if (entity.isExcludedFromBlueprints(stageNumber)) continue
          const luaEntity = wp.getWorldOrPreviewEntity(entity, stageNumber)
          if (!luaEntity) continue
          const unitNumber = luaEntity.unit_number
          if (unitNumber) result.add(unitNumber)
        }
      }
    }

    this.stagePlan.unitNumberFilter = result
  }

  title(): LocalisedString {
    return [L_GuiBlueprintBookTask.PreparingStage, this.stagePlan.stage.getSettings().name.get()]
  }
}

class TakeStageBlueprintStep implements BlueprintStep {
  constructor(
    readonly stagePlan: StageBlueprintPlan,
    readonly actualStack: LuaItemStack,
    readonly overrideableSettings: OverrideableBlueprintSettings,
    readonly stageSettings: StageBlueprintSettings,
  ) {}

  run(): void {
    const { stage, bbox } = this.stagePlan
    const stageName = stage.getSettings().name.get()
    const result = takeSingleBlueprint({
      stack: this.actualStack,
      settings: this.overrideableSettings satisfies BlueprintTakeSettings,
      surface: stage.getSurface(),
      bbox,
      unitNumberFilter: this.stagePlan.unitNumberFilter,
      additionalSettings: this.stagePlan.additionalSettings,
      stageName,
    })
    this.stagePlan.result = result
    if (this.actualStack.is_blueprint && this.actualStack.is_blueprint_setup()) {
      const customName = this.overrideableSettings.customBlueprintName
      this.actualStack.label = customName ?? stageName
      this.actualStack.blueprint_description = this.stageSettings.description
    }
    if (result) this.raiseSetupEvent(result)

    if (this.stagePlan.additionalBpStacks) {
      for (const stack of this.stagePlan.additionalBpStacks) {
        stack.set_stack(this.actualStack)
      }
    }
  }

  private raiseSetupEvent(result: BlueprintTakeResult): void {
    const { stage, bbox, projectPlan } = this.stagePlan
    if (projectPlan.playerIndex == nil) return
    script.raise_event(onPlayerSetupBlueprint, {
      player_index: projectPlan.playerIndex,
      surface: stage.getSurface(),
      area: bbox,
      stack: this.actualStack,
      entity_mapping: result.bpMapping,
    })
  }

  title(): LocalisedString {
    return [L_GuiBlueprintBookTask.TakeStageBlueprint, this.stagePlan.stage.getSettings().name.get()]
  }
}

class SetSelectedIndexTask implements BlueprintStep {
  constructor(
    readonly stack: LuaItemStack,
    readonly index: number,
  ) {}
  run(): void {
    this.stack.active_index = this.index
  }

  title(): LocalisedString {
    return ""
  }
}

class ExportBlueprintBookToFileStep implements BlueprintStep {
  constructor(
    readonly stack: LuaItemStack,
    readonly fileName: string,
    readonly player: LuaPlayer,
  ) {}

  run(): void {
    const [projectFileName] = string.gsub(this.fileName, "[^%w%-%_%.]", "_")
    const filename = `staged-builds/${projectFileName}.txt`
    const data = this.stack.export_stack()
    helpers.write_file(filename, data, false, this.player.index)
  }

  title(): LocalisedString {
    return [L_GuiBlueprintBookTask.ExportBlueprintBook]
  }
}

class ComputeAdditionalSettingsStep implements BlueprintStep {
  constructor(readonly stagePlan: StageBlueprintPlan) {}

  run(): void {
    const stage = this.stagePlan.stage
    const stageNumber = stage.stageNumber
    const project = stage.project
    const content = project.content
    const wp = project.getWorldPresentation()

    const additionalSettings = new LuaMap<UnitNumber, UnstagedEntityProps>()
    for (const entity of content.allEntities()) {
      if (entity.firstStage > stageNumber || (entity.lastStage && entity.lastStage < stageNumber)) continue

      const unstagedValue = entity.getUnstagedValue(stageNumber)
      if (unstagedValue) {
        const luaEntity = wp.getWorldOrPreviewEntity(entity, stageNumber)
        if (luaEntity && luaEntity.unit_number) {
          additionalSettings.set(luaEntity.unit_number, unstagedValue)
        }
      }
    }

    this.stagePlan.additionalSettings = isEmpty(additionalSettings) ? nil : additionalSettings
  }

  title(): LocalisedString {
    return [L_GuiBlueprintBookTask.PreparingStage, this.stagePlan.stage.getSettings().name.get()]
  }
}

class ShowBlueprintBookStringStep implements BlueprintStep {
  constructor(
    readonly stack: LuaItemStack,
    readonly player: LuaPlayer,
  ) {}

  run(): void {
    const title = this.stack.label ?? "<unnamed>"
    const blueprintString = this.stack.export_stack()
    showBlueprintString(this.player, L_GuiProjectSettings.BlueprintStringFor, title, blueprintString)
  }

  title(): LocalisedString {
    return [L_GuiBlueprintBookTask.ExportBlueprintBook]
  }
}

/** Steps use stage numbers from when the task was made. Adding stages at the end does not affect those. */
function haveStagesChanged({ project, stages }: ProjectBlueprintPlan): boolean {
  if (!stages) return false
  return !project.valid || stages.some((stage, i) => project.getStage(i + 1) != stage)
}

@RegisterClass("BlueprintCreationTask")
class BlueprintCreationTask extends EnumeratedItemsTask<BlueprintStep> {
  private cancelled?: true

  constructor(
    steps: BlueprintStep[],
    private inventory?: LuaInventory,
    private title?: LocalisedString,
    private projectPlans?: readonly ProjectBlueprintPlan[],
  ) {
    super(steps)
  }
  override step(): void {
    if (this.projectPlans?.some((plan) => haveStagesChanged(plan))) {
      this.cancel()
      return
    }
    super.step()
  }
  override isDone(): boolean {
    return this.cancelled == true || super.isDone()
  }
  override getTitle(): LocalisedString {
    return this.title
  }

  protected override doTask(task: BlueprintStep): void {
    task.run()
  }

  protected override getTitleForTask(task: BlueprintStep): LocalisedString {
    return task.title()
  }
  protected override done(): void {
    if (this.inventory?.valid) this.inventory.destroy()
  }
  override cancel(): void {
    this.cancelled = true
    this.done()
  }
}

class BlueprintingTaskBuilder {
  constructor(private readonly playerIndex: PlayerIndex) {}

  private inventory?: LuaInventory
  private projectPlans = new LuaMap<Project, ProjectBlueprintPlan>()
  private tasks: BlueprintStep[] = []

  private getPlanForProject(project: Project): ProjectBlueprintPlan {
    if (!this.projectPlans.has(project)) {
      const plan: ProjectBlueprintPlan = {
        project,
        stages: [...project.getAllStages()],
        playerIndex: this.playerIndex,
        stagePlans: new LuaMap(),
        excludeFromFutureBlueprintStages: new LuaSet(),
      }
      for (const stage of project.getAllStages()) {
        if (stage.getBlueprintSettingsView().excludeFromFutureBlueprints.get())
          plan.excludeFromFutureBlueprintStages.add(stage.stageNumber)
      }
      this.projectPlans.set(project, plan)
    }
    return this.projectPlans.get(project)!
  }

  private addNewStagePlan(
    projectPlan: ProjectBlueprintPlan,
    stack: LuaItemStack | nil,
    stage: Stage,
    overridableSettings: OverrideableBlueprintSettings,
    stageSettings: StageBlueprintSettings,
  ): StageBlueprintPlan {
    const plan: StageBlueprintPlan = {
      stack,
      stage,
      bbox: stage.getBlueprintBBox(),
      projectPlan,
      overridableSettings,
      stageSettings,
      result: nil,
    }
    projectPlan.stagePlans.set(stage.stageNumber, plan)
    return plan
  }

  private ensureTilesTaken(projectInfo: ProjectBlueprintPlan, stage: Stage) {
    const stagePlan = projectInfo.stagePlans.get(stage.stageNumber)
    if (!stagePlan) {
      this.addNewStagePlan(
        projectInfo,
        nil,
        stage,
        getCurrentOverridableBpSettings(stage),
        getCurrentBpStageSettings(stage),
      )
    }
  }

  queueBlueprintTask(
    stage: Stage,
    stack: LuaItemStack,
  ):
    | {
        result: BlueprintTakeResult | nil
      }
    | nil {
    const projectPlan = this.getPlanForProject(stage.project)
    const existingStagePlan = projectPlan.stagePlans.get(stage.stageNumber)
    if (existingStagePlan) {
      if (!existingStagePlan.stack) {
        existingStagePlan.stack = stack
      } else {
        ;(existingStagePlan.additionalBpStacks ??= []).push(stack)
        return nil
      }
    }

    const settings = existingStagePlan?.overridableSettings ?? getCurrentOverridableBpSettings(stage)
    const stageSettings = existingStagePlan?.stageSettings ?? getCurrentBpStageSettings(stage)
    const plan = existingStagePlan ?? this.addNewStagePlan(projectPlan, stack, stage, settings, stageSettings)
    return plan
  }

  addAllBpTasks(): this {
    for (const [, projectPlan] of this.projectPlans) {
      for (const [, stagePlan] of projectPlan.stagePlans) {
        this.addTakeBlueprintTasks(projectPlan, stagePlan)
      }
    }
    return this
  }

  addTask(task: BlueprintStep): this {
    this.tasks.push(task)
    return this
  }

  build(taskTitle: (LocalisedString & object) | nil): BlueprintCreationTask {
    const projectPlans: ProjectBlueprintPlan[] = []
    for (const [, plan] of this.projectPlans) projectPlans.push(plan)
    return new BlueprintCreationTask(this.tasks, this.inventory, taskTitle, projectPlans)
  }

  private hasExcludedEntitiesAtStage(projectPlan: ProjectBlueprintPlan, stageNumber: StageNumber): boolean {
    if (!projectPlan.stagesWithExcludedEntities) {
      const stages = new LuaSet<StageNumber>()
      for (const entity of projectPlan.project.content.allEntities()) {
        const allStages = entity.getPropertyAllStages("excludedFromBlueprints")
        if (allStages) {
          for (const [stage] of pairs(allStages)) {
            stages.add(stage)
          }
        }
      }
      projectPlan.stagesWithExcludedEntities = stages
    }
    return projectPlan.stagesWithExcludedEntities.has(stageNumber)
  }

  private addTakeBlueprintTasks(projectPlan: ProjectBlueprintPlan, stagePlan: StageBlueprintPlan): void {
    const { stack } = stagePlan
    let blueprintTakeSettings: BlueprintTakeSettings = stagePlan.overridableSettings

    let actualStack: LuaItemStack

    if (!stack) {
      stagePlan.stack = actualStack = this.getNewTempStack()
      blueprintTakeSettings = getDefaultBlueprintSettings()
    } else {
      actualStack = stack
    }
    const stageNumber = stagePlan.stage.stageNumber
    if (
      blueprintTakeSettings.stageLimit != nil ||
      !projectPlan.excludeFromFutureBlueprintStages.isEmpty() ||
      this.hasExcludedEntitiesAtStage(projectPlan, stageNumber)
    ) {
      this.ensureHasComputeChangedEntities(projectPlan)
      this.tasks.push(new ComputeUnitNumberFilterStep(projectPlan, stagePlan, blueprintTakeSettings.stageLimit))
    }
    this.tasks.push(new ComputeAdditionalSettingsStep(stagePlan))
    this.tasks.push(new TakeStageBlueprintStep(stagePlan, actualStack, blueprintTakeSettings, stagePlan.stageSettings))
  }

  private ensureHasComputeChangedEntities(projectInfo: ProjectBlueprintPlan): void {
    if (!projectInfo.changedEntities) {
      projectInfo.changedEntities = new Ref()
      projectInfo.firstStageEntities = new Ref()
      this.tasks.push(new ComputeChangedEntitiesStep(projectInfo))
    }
  }

  getNewTempStack(): LuaItemStack {
    const inventory = (this.inventory ??= game.create_inventory(4))
    let [stack] = inventory.find_empty_stack()
    if (stack) {
      stack.set_stack("blueprint")
      return stack
    }
    inventory.resize(inventory.length * 2)
    ;[stack] = inventory.find_empty_stack()
    if (!stack) {
      error("Could not find empty stack after resizing inventory")
    }
    stack.set_stack("blueprint")
    return stack
  }

  cleanup(): void {
    if (this.inventory && this.inventory.valid) this.inventory.destroy()
  }
}

export function takeStageBlueprint(stage: Stage, player: LuaPlayer): boolean {
  const stack = player.cursor_stack
  if (!stack) return false
  const builder = new BlueprintingTaskBuilder(player.index)
  const plan = builder.queueBlueprintTask(stage, stack)
  const task = builder.addAllBpTasks().build(nil)
  runEntireTask(task)
  return plan?.result != nil
}

function addCreateDefaultBookTasks(builder: BlueprintingTaskBuilder, project: Project, stack: LuaItemStack) {
  stack.set_stack("blueprint-book")
  stack.label = project.settings.projectName.get()
  const bookInventory = stack.get_inventory(defines.inventory.item_main)!

  for (const stage of project.getAllStages()) {
    bookInventory.insert("blueprint")
    const bpStack = bookInventory[bookInventory.length - 1]
    builder.queueBlueprintTask(stage, bpStack)
  }
  builder.addAllBpTasks()
}

function addCompileBookTemplateTasks(
  builder: BlueprintingTaskBuilder,
  srcStack: LuaItemStack,
  destStack: LuaItemStack,
): void {
  if (!destStack.set_stack(srcStack)) return

  function visit(book: LuaItemStack) {
    const bookInventory = book.get_inventory(defines.inventory.item_main)!
    for (let i = 0; i < bookInventory.length; i++) {
      const bpStack = bookInventory[i]
      if (!bpStack.valid_for_read) continue

      const stage = getReferencedStage(bpStack)
      if (stage) {
        bpStack.set_stack("blueprint")
        builder.queueBlueprintTask(stage, bpStack)
        continue
      }
      if (bpStack.is_blueprint_book) {
        visit(bpStack)
      }
    }
  }
  visit(destStack)
  builder.addAllBpTasks()
  builder.addTask(new SetSelectedIndexTask(destStack, 1))
}

function addBlueprintBookTasks(project: Project, builder: BlueprintingTaskBuilder, stack: LuaItemStack): void {
  const template = project.settings.blueprintBookTemplate.get(project.settings.projectName.get())
  if (template) {
    addCompileBookTemplateTasks(builder, template, stack)
  } else {
    addCreateDefaultBookTasks(builder, project, stack)
  }
}

export function submitProjectBlueprintBookTask(project: Project, player: LuaPlayer): void {
  const stack = player.cursor_stack
  if (!stack) return
  const builder = new BlueprintingTaskBuilder(player.index)
  addBlueprintBookTasks(project, builder, stack)
  submitTask(builder.build([L_GuiBlueprintBookTask.AssemblingBlueprintBook]))
}

export function exportBlueprintBookToFile(project: Project, player: LuaPlayer): string | nil {
  const builder = new BlueprintingTaskBuilder(player.index)
  const stack = builder.getNewTempStack()
  stack.set_stack("blueprint-book")

  addBlueprintBookTasks(project, builder, stack)

  let name = project.settings.projectName.get()
  if (name == "") name = `Unnamed-project-${project.id}`
  name = string.gsub(name, "[^%w%-%_%.]", "_")[0]
  name = `staged-blueprints/${name}`

  builder.addTask(new ExportBlueprintBookToFileStep(stack, name, player))

  const task = builder.build([L_GuiBlueprintBookTask.AssemblingBlueprintBook])
  submitTask(task)

  return name
}

export function exportBlueprintBookToString(project: Project, player: LuaPlayer): void {
  const builder = new BlueprintingTaskBuilder(player.index)
  const stack = builder.getNewTempStack()
  stack.set_stack("blueprint-book")

  addBlueprintBookTasks(project, builder, stack)

  builder.addTask(new ShowBlueprintBookStringStep(stack, player))

  const task = builder.build([L_GuiBlueprintBookTask.AssemblingBlueprintBook])
  submitTask(task)
}
