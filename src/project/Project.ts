// Copyright (c) 2022-2026 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later
import { LuaSurface, SurfaceIndex } from "factorio:runtime"
import { BlueprintSettingsTable } from "../blueprints/blueprint-settings"
import { Events, isEmpty, Mutable, RegisterClass } from "../lib"
import { BBox } from "../lib/geometry"
import { newProjectContent, ProjectContent } from "./content/ProjectContent"
import { StageNumber } from "./content/ProjectEntity"
import type { WorldEntityLookup } from "./content/WorldEntityLookup"

import type { PlayerEdits, TileActions, WorldEdits } from "./actions"
import { getStageAtSurface } from "./project-refs"
import { getProjectServices } from "./project-services"
import { addProject, removeProject, stageAdded, stageDeleted } from "./ProjectList"
import { ProjectSettings, StageSettingsData } from "./ProjectSettings"
import { rebuildStage } from "./stage-operations"
import { EntityStorage } from "./world/EntityStorage"
import { ProjectSurfaces } from "./world/ProjectSurfaces"
import { getDefaultSurfaceSettings, SurfaceSettings } from "./world/surfaces"
import type { WorldEntityTypes } from "./world/world-entity-types"

export type ProjectId = number & {
  _projectIdBrand: never
}
export type StageId = number & {
  _stageIdBrand: never
}

export interface Project {
  readonly id: ProjectId

  readonly settings: ProjectSettings
  readonly surfaces: ProjectSurfaces
  readonly content: ProjectContent
  readonly entityStorage: EntityStorage<WorldEntityTypes>

  readonly valid: boolean

  getWorldEdits(): WorldEdits
  getPlayerEdits(): PlayerEdits
  getTileActions(): TileActions
  getWorldEntities(): WorldEntityLookup

  getStage(stageNumber: StageNumber): Stage | nil
  getAllStages(): readonly Stage[]
  getStageById(stageId: StageId): Stage | nil

  insertStage(index: StageNumber): Stage
  mergeStage(index: StageNumber): void
  discardStage(index: StageNumber): void

  delete(): void
}

export interface StageSettings {
  name: string
}

export interface Stage {
  readonly stageNumber: StageNumber

  readonly project: Project

  getSurface(): LuaSurface

  getID(): StageId

  getWorldEdits(): WorldEdits
  getPlayerEdits(): PlayerEdits

  getSettings(): StageSettingsData
  getBlueprintSettingsView(): BlueprintSettingsTable
  getBlueprintBBox(): BBox
  readonly valid: boolean
  deleteByMerging(): void
  discardInProject(): void
}

declare const storage: {
  nextProjectId: ProjectId
  projects: ProjectImpl[]
  surfaceIndexToStage: LuaMap<SurfaceIndex, StageImpl>
  nextStageId?: StageId
}
Events.on_init(() => {
  storage.nextProjectId = 1 as ProjectId
  storage.projects = []
  storage.surfaceIndexToStage = new LuaMap()
})

export { getAllProjects, moveProjectDown, moveProjectUp } from "./ProjectList"

declare const luaLength: LuaLength<Record<number, any>, number>

@RegisterClass("Assembly") // named differently for legacy reasons
class ProjectImpl implements Project {
  readonly settings: ProjectSettings
  readonly surfaces: ProjectSurfaces

  content: ProjectContent
  readonly entityStorage = new EntityStorage<WorldEntityTypes>()

  valid = true
  private readonly stages: Record<number, StageImpl> = {}

  constructor(
    readonly id: ProjectId,
    name: string,
    initialNumStages: number,
    surfaceSettings: SurfaceSettings | nil = getDefaultSurfaceSettings(),
    content: ProjectContent = newProjectContent(),
  ) {
    this.content = content
    this.settings = new ProjectSettings(name, surfaceSettings)
    this.surfaces = new ProjectSurfaces(this.settings)
    for (const i of $range(1, initialNumStages)) {
      this.settings.insertStageSettings(i, `Stage ${i}`)
      const [surface] = this.surfaces.createSurface(i, this.content.computeBoundingBox())
      const stage = new StageImpl(this, i)
      this.stages[i] = stage
      this.registerStageInSurfaceMap(stage, surface)
    }
  }

  static create(
    name: string,
    initialNumStages: number,
    surfaceSettings: SurfaceSettings | nil = getDefaultSurfaceSettings(),
    content?: ProjectContent,
  ): ProjectImpl {
    const project = new ProjectImpl(
      storage.nextProjectId++ as ProjectId,
      name,
      initialNumStages,
      surfaceSettings,
      content,
    )
    addProject(project)
    project.registerEvents()
    if (project.settings.isSpacePlatform()) {
      initSpacePlatform(project)
    }
    return project
  }

  getWorldEdits(): WorldEdits {
    return getProjectServices(this).worldEdits
  }

  getPlayerEdits(): PlayerEdits {
    return getProjectServices(this).playerEdits
  }

  getTileActions(): TileActions {
    return getProjectServices(this).tileActions
  }

  getWorldEntities(): WorldEntityLookup {
    return getProjectServices(this).worldPresentation
  }

  registerEvents(): void {
    this.surfaces.registerEvents()
  }

  getStage(stageNumber: StageNumber): Stage | nil {
    return this.stages[stageNumber]
  }
  getAllStages(): readonly StageImpl[] {
    return this.stages as unknown as readonly StageImpl[]
  }
  getStageById(stageId: StageId): Stage | nil {
    for (const [, stage] of pairs(this.stages)) {
      if (stage.id == stageId) return stage
    }
    return nil
  }

  insertStage(stageNumber: StageNumber): Stage {
    this.assertValid()
    getProjectServices(this).transactions.assertNoneOpen()
    const newLastStage = this.settings.stageCount() + 1
    assert(stageNumber >= 1 && stageNumber <= newLastStage, "Invalid new stage number")

    getProjectServices(this).mutator.insertStage(stageNumber)
    getProjectServices(this).worldPresentation.onStageInserted(stageNumber)

    const name = this.settings.getNewStageName(stageNumber)
    this.settings.insertStageSettings(stageNumber, name)

    const [, hub] = this.surfaces.insertSurface(stageNumber, this.content.computeBoundingBox())

    const newStage = new StageImpl(this, stageNumber)
    table.insert(this.stages as unknown as Stage[], stageNumber, newStage)
    for (const i of $range(stageNumber, luaLength(this.stages))) {
      this.stages[i].stageNumber = i
    }

    this.rebuildSurfaceMap()

    this.settings.blueprintBookTemplate.onStageInserted(stageNumber, this)

    if (hub) {
      this.getWorldEdits().rebuildEntity(hub, stageNumber)
    }
    rebuildStage(newStage)
    stageAdded.raise(this, newStage)
    return newStage
  }

  private deleteStage(index: StageNumber, isMerge: boolean): void {
    this.assertValid()
    getProjectServices(this).transactions.assertNoneOpen()
    const stage = this.stages[index]
    assert(stage != nil, "invalid stage number")
    if (this.settings.stageCount() == 1) {
      this.delete()
      return
    }

    this.unregisterStageFromSurfaceMap(stage)
    ;(stage as Mutable<Stage>).valid = false
    this.surfaces.deleteSurface(index)

    table.remove(this.stages as unknown as Stage[], index)
    this.settings.removeStageSettings(index)
    for (const i of $range(index, this.settings.stageCount())) {
      this.stages[i].stageNumber = i
    }

    this.rebuildSurfaceMap()

    getProjectServices(this).worldPresentation.onStageDeleted(index)
    if (isMerge) getProjectServices(this).mutator.mergeStage(index)
    else this.discardContentInStage(index)
    const adjacentStage = index == 1 ? 1 : index - 1
    rebuildStage(this.stages[adjacentStage])

    stageDeleted.raise(this, stage)
  }

  /** The stage must already be gone from the world, as the world is updated with the new stage numbers. */
  private discardContentInStage(index: StageNumber): void {
    const { mutator, transactions } = getProjectServices(this)
    transactions.transaction(() => mutator.discardStage(index))
  }

  mergeStage(index: StageNumber): void {
    this.deleteStage(index, true)
  }

  discardStage(index: StageNumber): void {
    this.deleteStage(index, false)
  }

  delete(): void {
    if (!this.valid) return
    this.settings.blueprintBookTemplate.destroy()
    this.valid = false
    for (const [, stage] of pairs(this.stages)) {
      this.unregisterStageFromSurfaceMap(stage)
      ;(stage as Mutable<Stage>).valid = false
    }
    this.surfaces.destroyAll()
    removeProject(this)
    this.surfaces.close()
  }

  private registerStageInSurfaceMap(stage: StageImpl, surface: LuaSurface): void {
    storage.surfaceIndexToStage.set(surface.index, stage)
  }

  private unregisterStageFromSurfaceMap(stage: StageImpl): void {
    const surface = this.surfaces.getSurface(stage.stageNumber)
    if (surface) storage.surfaceIndexToStage.delete(surface.index)
  }

  private rebuildSurfaceMap(): void {
    for (const [, stage] of pairs(this.stages)) {
      const surface = this.surfaces.getSurface(stage.stageNumber)
      if (surface) storage.surfaceIndexToStage.set(surface.index, stage)
    }
  }

  private assertValid(): void {
    if (!this.valid) error("Project is invalid")
  }

  __tostring(): string {
    return `<Project ${this.id} "${this.settings.projectName.get()}">`
  }
}

function initSpacePlatform(project: ProjectImpl): void {
  for (const stage of project.getAllStages()) {
    const surface = stage.getSurface()
    for (const hub of surface.find_entities_filtered({ type: "space-platform-hub" })) {
      project.getWorldEdits().rebuildEntity(hub, stage.stageNumber)
    }
  }

  if (!isEmpty(project.content.tiles)) return
  const firstStage = project.getStage(1)!
  const tiles = firstStage.getSurface().find_tiles_filtered({ name: "space-platform-foundation" })
  project.getTileActions().onTilesBuilt(tiles, 1)
}

export function createProject(
  name: string,
  initialNumStages: number,
  surfaceSettings: SurfaceSettings | nil = getDefaultSurfaceSettings(),
  content?: ProjectContent,
): Project {
  return ProjectImpl.create(name, initialNumStages, surfaceSettings, content)
}

export function _deleteAllProjects(): void {
  while (storage.projects.length > 0) {
    storage.projects[0].delete()
  }
  assert(storage.projects.length == 0)
  storage.nextStageId = nil
  storage.nextProjectId = 1 as ProjectId
}

@RegisterClass("Stage")
class StageImpl implements Stage {
  readonly valid = true

  id?: StageId

  constructor(
    public project: ProjectImpl,
    public stageNumber: StageNumber,
  ) {}

  getWorldEdits(): WorldEdits {
    return this.project.getWorldEdits()
  }

  getPlayerEdits(): PlayerEdits {
    return this.project.getPlayerEdits()
  }

  getSurface(): LuaSurface {
    return this.project.surfaces.getSurface(this.stageNumber)!
  }

  getSettings(): StageSettingsData {
    return this.project.settings.getStageSettings(this.stageNumber)
  }

  getBlueprintSettingsView(): BlueprintSettingsTable {
    return this.project.settings.getBlueprintSettingsView(this.stageNumber)
  }

  getBlueprintBBox(): BBox {
    return this.project.content.computeBoundingBox() ?? BBox.coords(-20, -20, 20, 20)
  }

  getID(): StageId {
    if (this.id == nil) {
      this.id = (storage.nextStageId ?? 1) as StageId
      storage.nextStageId = (this.id + 1) as StageId
    }
    return this.id
  }

  deleteByMerging(): void {
    if (!this.valid) return
    this.project.mergeStage(this.stageNumber)
  }

  discardInProject(): void {
    if (!this.valid) return
    this.project.discardStage(this.stageNumber)
  }

  __tostring(): string {
    if (!this.valid) return `<Stage ${this.stageNumber} (invalid)>`
    return `<Stage ${this.stageNumber} "${this.getSettings().name.get()}" of "${this.project.settings.projectName.get()}">`
  }
}

Events.on_pre_surface_deleted((e) => {
  const stage = getStageAtSurface(e.surface_index)
  if (stage != nil) stage.deleteByMerging()
})
