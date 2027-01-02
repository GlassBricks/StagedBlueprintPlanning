// Copyright (c) 2022-2023 GlassBricks
// SPDX-FileCopyrightText: 2025 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { LuaEntity, LuaInventory, LuaRenderObject, LuaSurface, SignalID, SurfaceIndex } from "factorio:runtime"
import {
  BlueprintSettingsOverrideTable,
  BlueprintSettingsTable,
  BlueprintTakeSettings,
  createStageBlueprintSettingsTable,
  iconNumbers,
  OverrideableBlueprintSettings,
  StageBlueprintSettingsTable,
} from "../blueprints/blueprint-settings"
import { isEmpty, Mutable, MutableProperty, PRecord, property, SimpleEvent, Subscription } from "../lib"
import { Position } from "../lib/geometry"
import { Migrations } from "../lib/migration"
import { cancelCurrentTask, getCurrentTask } from "../lib/task"
import { newNilPlaceholder } from "../utils/diff-value"
import { PropertiesTable } from "../utils/properties-obj"
import { BlueprintBookTemplate } from "./BlueprintBookTemplate"
import { newMap2d } from "./content/map2d"
import { newEpoch } from "./content/ProjectContent"
import {
  EntityId,
  InternalProjectEntity,
  ProjectEntity,
  StageNumber,
  StageProperties,
  takeNewEntityId,
} from "./content/ProjectEntity"
import { createProjectTile, ProjectTile } from "./content/ProjectTile"
import { normalizeStagedData } from "./content/staged-data-normalize"
import { Project } from "./Project"
import { getProjectServices } from "./project-services"
import { getAllProjects } from "./ProjectList"
import { ProjectSettings, StageSettingsData } from "./ProjectSettings"
import { rebuildAllStages, RebuildAllStagesTask, resyncWithWorld, ResyncWithWorldTask } from "./stage-operations"
import { EntityStorage } from "./world/EntityStorage"
import { ProjectSurfaces } from "./world/ProjectSurfaces"
import {
  getDefaultSurfaceSettings,
  readSurfaceSettings,
  SurfaceSettings,
  updateStageSurfaceName,
} from "./world/surfaces"
import type { WorldEntityTypes } from "./world/world-entity-types"

declare const luaLength: LuaLength<Record<number, any>, number>

interface OldStage {
  surface?: LuaSurface
  surfaceIndex?: SurfaceIndex
  name?: MutableProperty<string>
  blueprintOverrideSettings?: BlueprintSettingsOverrideTable
  stageBlueprintSettings?: StageBlueprintSettingsTable
  subscription?: Subscription
}

interface OldProject {
  name?: MutableProperty<string>
  landfillTile?: MutableProperty<string | nil>
  stagedTilesEnabled?: MutableProperty<boolean>
  defaultBlueprintSettings?: PropertiesTable<OverrideableBlueprintSettings>
  surfaceSettings?: SurfaceSettings
  blueprintBookTemplateInv?: LuaInventory
  localEvents?: SimpleEvent<any>
  stages: Record<number, unknown>
  settings?: ProjectSettings
  surfaces?: ProjectSurfaces
}

Migrations.early("2.4.0", () => {
  interface Pre24Stage {
    stageBlueprintSettings?: BlueprintSettingsOverrideTable
    blueprintOverrideSettings?: BlueprintSettingsOverrideTable
  }
  for (const project of getAllProjects()) {
    for (const stage of project.getAllStages()) {
      const pre = stage as unknown as Pre24Stage
      if (pre.blueprintOverrideSettings != nil || pre.stageBlueprintSettings == nil) continue
      const post = stage as unknown as OldStage
      post.blueprintOverrideSettings = pre.stageBlueprintSettings
      post.stageBlueprintSettings = createStageBlueprintSettingsTable()
    }
  }
})

Migrations.early("2.14.0", () => {
  for (const project of getAllProjects()) {
    const old = project as unknown as OldProject
    if (old.settings) continue

    const blueprintBookTemplate = old.blueprintBookTemplateInv
      ? BlueprintBookTemplate._fromOldInventory(old.blueprintBookTemplateInv)
      : new BlueprintBookTemplate()
    delete old.blueprintBookTemplateInv

    const stageSettings: Record<number, StageSettingsData> = {}
    const surfaces: LuaSurface[] = []
    const numStages = luaLength(old.stages)
    for (const i of $range(1, numStages)) {
      const oldStage = old.stages[i] as OldStage
      stageSettings[i] = {
        name: oldStage.name!,
        blueprintOverrideSettings: oldStage.blueprintOverrideSettings!,
        stageBlueprintSettings: oldStage.stageBlueprintSettings!,
      }
      surfaces.push(oldStage.surface!)

      delete oldStage.surface
      delete oldStage.surfaceIndex
      delete oldStage.blueprintOverrideSettings
      delete oldStage.stageBlueprintSettings
      delete oldStage.name
      oldStage.subscription?.close()
      delete oldStage.subscription
    }

    old.settings = ProjectSettings._fromOld({
      projectName: old.name!,
      landfillTile: old.landfillTile!,
      stagedTilesEnabled: old.stagedTilesEnabled!,
      defaultBlueprintSettings: old.defaultBlueprintSettings!,
      surfaceSettings: old.surfaceSettings ?? getDefaultSurfaceSettings(),
      blueprintBookTemplate,
      stageSettings,
    })

    old.surfaces = ProjectSurfaces._fromExisting(surfaces, old.settings)

    delete old.name
    delete old.landfillTile
    delete old.stagedTilesEnabled
    delete old.defaultBlueprintSettings
    delete old.surfaceSettings

    old.localEvents?.closeAll()
    delete old.localEvents
  }
})

// Early, as other migrations use the project's services and `allEntities()`.
Migrations.early($CURRENT_VERSION, () => {
  for (const project of getAllProjects()) {
    closeOldEvents(project)
    moveServicesOutOfStorage(project)
    assignEntityIds(project)
  }
})

function closeOldEvents(project: Project): void {
  interface ProjectWithEvents {
    stageAdded?: SimpleEvent<unknown>
    preStageDeleted?: SimpleEvent<unknown>
    stageDeleted?: SimpleEvent<unknown>
  }
  const old = project as ProjectWithEvents
  old.stageAdded?.closeAll()
  old.preStageDeleted?.closeAll()
  old.stageDeleted?.closeAll()
  delete old.stageAdded
  delete old.preStageDeleted
  delete old.stageDeleted
}

function moveServicesOutOfStorage(project: Project): void {
  interface ProjectWithServices {
    actions?: unknown
    worldPresentation?: { entityStorage: EntityStorage<WorldEntityTypes> }
  }
  const old = project as unknown as ProjectWithServices
  ;(project as Mutable<Project>).entityStorage = old.worldPresentation?.entityStorage ?? new EntityStorage()
  delete old.worldPresentation
  delete old.actions
  for (const stage of project.getAllStages()) delete (stage as { actions?: unknown }).actions

  delete (project.content as { observer?: unknown }).observer
}

function assignEntityIds(project: Project): void {
  interface MigratedContent {
    entities?: LuaSet<ProjectEntity>
    byId: LuaMap<EntityId, ProjectEntity>
    epoch: number
  }
  const content = project.content as unknown as MigratedContent
  const byId = new LuaMap<EntityId, ProjectEntity>()
  for (const entity of content.entities!) {
    const id = takeNewEntityId()
    ;(entity as Mutable<ProjectEntity>).id = id
    byId.set(id, entity)
  }
  delete content.entities
  content.byId = byId
  content.epoch = newEpoch()
}

Migrations.to("2.2.0", () => {
  for (const project of getAllProjects()) {
    for (const entity of project.content.allEntities()) {
      if (project.content.hasEntity(entity) && entity.isMovable()) {
        const oldLastStage = entity.lastStage
        if (oldLastStage != entity.firstStage) {
          entity._asMut().setLastStage(entity.firstStage)
          project.getPlayerEdits().resetVehicleLocation(entity)
        }
      }
    }
    for (const stage of project.getAllStages()) {
      stage.getSurface().ignore_surface_conditions = true
    }
  }
})

interface OldBlueprintSettings {
  1: SignalID | nil
  2: SignalID | nil
  3: SignalID | nil
  4: SignalID | nil
}
Migrations.to("2.5.2", () => {
  for (const project of getAllProjects()) {
    const projectBpSettings = project.settings.defaultBlueprintSettings
    function migrateIconNumbers(table: Record<keyof BlueprintTakeSettings, unknown>) {
      assume<Mutable<OldBlueprintSettings>>(table)
      for (const number of iconNumbers) {
        table[`icon${number}`] = table[number] || table[tostring(number) as "1" | "2" | "3" | "4"]
      }
    }
    migrateIconNumbers(projectBpSettings)
    for (const stage of project.getAllStages()) {
      migrateIconNumbers(stage.getSettings().blueprintOverrideSettings)
    }
  }
})
Migrations.to("2.6.4", () => {
  for (const project of getAllProjects()) {
    const projectBpSettings = project.settings.defaultBlueprintSettings
    function deleteOldNumberKeys(table: Record<string, unknown>) {
      assume<Mutable<OldBlueprintSettings>>(table)
      for (const number of iconNumbers) {
        delete table[number]
        delete table[tostring(number) as "1" | "2" | "3" | "4"]
      }
    }
    deleteOldNumberKeys(projectBpSettings)
    for (const stage of project.getAllStages()) {
      deleteOldNumberKeys(stage.getSettings().blueprintOverrideSettings)
    }
  }
})

interface OldProjectTile {
  firstStage: StageNumber
  firstValue: string
  stageDiffs?: PRecord<StageNumber, string>
  lastStage: StageNumber | nil
  position: Position
}

Migrations.to("2.8.0", () => {
  interface HasRegisterEvents {
    registerEvents(): void
  }
  for (const project of getAllProjects()) {
    ;(project as unknown as HasRegisterEvents).registerEvents()
    for (const stage of project.getAllStages()) {
      updateStageSurfaceName(stage.getSurface(), project.settings.projectName.get(), stage.getSettings().name.get())
    }

    const settings = readSurfaceSettings(project.getStage(1)!.getSurface())
    project.settings.surfaceSettings = { ...getDefaultSurfaceSettings(), ...settings }

    // Migrate tiles from old format to new sparse array format
    const tilesToMigrate: OldProjectTile[] = []

    for (const [, row] of pairs<PRecord<number, PRecord<number, unknown>>>(project.content.tiles)) {
      for (const [, tile] of pairs(row)) {
        const old = tile as unknown as OldProjectTile
        tilesToMigrate.push(old)
      }
    }
    const newTiles = newMap2d<ProjectTile>()
    project.content.tiles = newTiles

    for (const old of tilesToMigrate) {
      const newTile = createProjectTile()
      const position = old.position

      newTile.values[old.firstStage] = old.firstValue

      if (old.stageDiffs) {
        for (const [stage, value] of pairs(old.stageDiffs)) {
          newTile.values[stage] = value
        }
      }

      if (old.lastStage != nil) {
        newTile.values[old.lastStage + 1] = newNilPlaceholder()
      }

      newTiles.set(position.x, position.y, newTile)
    }
  }
})

Migrations.to("2.8.4", () => {
  for (const project of getAllProjects()) {
    for (const stage of project.getAllStages()) {
      game.forces.player.set_surface_hidden(stage.getSurface(), true)
    }
  }
})

Migrations.to("2.12.0", () => {
  for (const project of getAllProjects()) {
    assume<Mutable<BlueprintSettingsTable>>(project.settings.defaultBlueprintSettings)
    project.settings.defaultBlueprintSettings.customBlueprintName = property(nil)

    for (const stage of project.getAllStages()) {
      const overrideSettings = stage.getSettings().blueprintOverrideSettings
      assume<Mutable<BlueprintSettingsOverrideTable>>(overrideSettings)
      overrideSettings.customBlueprintName = property(nil)
    }
  }
})

Migrations.to("2.14.0", () => {
  for (const project of getAllProjects()) {
    interface OldUserProject {
      worldUpdates?: unknown
      updates?: unknown
      subscription?: { close(): void }
    }
    const old = project as unknown as OldUserProject
    delete old.worldUpdates
    delete old.updates
    old.subscription?.close()
    delete old.subscription

    ;(project as unknown as { registerEvents(): void }).registerEvents()

    interface OldProjectEntity {
      [stage: StageNumber]: LuaEntity | nil
    }
    const es = project.entityStorage
    for (const entity of project.content.allEntities()) {
      const old = entity as unknown as OldProjectEntity
      for (const [k, v] of pairs(old)) {
        if (typeof k == "number") {
          es.set(entity, "worldOrPreviewEntity", k, v)
          delete old[k]
        }
      }
    }
  }
})

Migrations.to("2.16.0", () => {
  interface OldProjectEntity {
    isNewRollingStock?: true
  }
  for (const project of getAllProjects()) {
    for (const entity of project.content.allEntities()) {
      delete (entity as unknown as OldProjectEntity).isNewRollingStock
    }
  }
})

// In this order: each step relies on the ones before it.
Migrations.to($CURRENT_VERSION, () => {
  for (const project of getAllProjects()) {
    delete (project.content as { batchDepth?: number }).batchDepth
    for (const entity of project.content.allEntities()) removeOldHighlights(entity._asMut())
    deleteSettingsRemnants(project)
    fixLastStageBeforeFirstStage(project)
    normalizeAllStagedData(project)
    redrawAllHighlights(project)
  }
  restartOldStageTask()
})

type OldStageProperties = Record<string, Record<StageNumber, LuaEntity | LuaRenderObject>>

/** Releases before 2.14 kept highlights in `stageProperties`. Destroys and removes them. */
export function removeOldHighlights(entity: InternalProjectEntity): void {
  const { stageProperties } = entity
  if (!stageProperties) return
  const currentKeys: string[] = keys<StageProperties>()
  for (const [key, byStage] of pairs(stageProperties as unknown as OldStageProperties)) {
    if (currentKeys.includes(key)) continue
    for (const [, highlight] of pairs(byStage)) {
      if (highlight.valid) highlight.destroy()
    }
    delete (stageProperties as unknown as OldStageProperties)[key]
  }
  if (isEmpty(stageProperties)) delete entity.stageProperties
}

/** Deleting an entity updates the world, and can leave old highlights. */
function deleteSettingsRemnants(project: Project): void {
  interface OldProjectEntity {
    isSettingsRemnant?: true
  }
  for (const entity of project.content.allEntities()) {
    if (!project.content.hasEntity(entity) || !(entity as OldProjectEntity).isSettingsRemnant) continue
    getProjectServices(project).mutator.deleteEntity(entity)
    // deleteEntity only destroys highlights of the current types, which may not include the remnant one.
    project.entityStorage.deleteAllForEntity(entity)
  }
}

/** Merging stage 1 left entities that were only in stage 1 like this. Refreshing a settings remnant would build it again. */
function fixLastStageBeforeFirstStage(project: Project): void {
  for (const entity of project.content.allEntities()) {
    const { firstStage, lastStage } = entity
    if (!lastStage || lastStage >= firstStage) continue
    entity._asMut().setLastStage(firstStage)
    getProjectServices(project).transactions.markDirty(entity)
  }
}

function normalizeAllStagedData(project: Project): void {
  for (const entity of project.content.allEntities()) {
    if (!project.content.hasEntity(entity)) continue
    if (normalizeStagedData(entity._asMut())) getProjectServices(project).transactions.markDirty(entity)
  }
}

/** The steps before change where highlights should be. Some were also never removed, or never drawn. */
function redrawAllHighlights(project: Project): void {
  const highlights = getProjectServices(project).worldPresentation["highlights"]
  for (const entity of project.content.allEntities()) highlights.redrawAllHighlights(entity)
}

/** An old running task has stage numbers instead of stages. The new one can run at once. */
function restartOldStageTask(): void {
  interface OldStageTask {
    actions?: { content: unknown }
    worldPresentation?: { content: unknown }
  }
  const task = getCurrentTask()
  if (!(task instanceof ResyncWithWorldTask || task instanceof RebuildAllStagesTask)) return
  const { actions, worldPresentation } = task as unknown as OldStageTask
  const content = (actions ?? worldPresentation)?.content
  const project = getAllProjects().find((p) => p.content == content)
  if (!project) cancelCurrentTask()
  else if (task instanceof ResyncWithWorldTask) resyncWithWorld(project)
  else rebuildAllStages(project)
}
