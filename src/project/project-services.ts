// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { PlayerEdits, WorldEdits } from "./actions"
import type { InternalProjectContent } from "./content/ProjectContent"
import type { Project } from "./Project"
import { ProjectMutator } from "./world/ProjectMutator"
import { WorldPresentation } from "./world/WorldPresentation"

export interface ProjectServices {
  readonly worldEdits: WorldEdits
  readonly playerEdits: PlayerEdits
  readonly mutator: ProjectMutator
  readonly worldPresentation: WorldPresentation
}

const servicesByProject = setmetatable(new LuaTable<Project, ProjectServices>(), { __mode: "k" })

/**
 * Services hold no data of their own, so they are never in `storage`. They are made on first use, which can be at a
 * different time for each player in multiplayer, so making them must not change `storage` or the game.
 */
export function getProjectServices(project: Project): ProjectServices {
  const existing = servicesByProject.get(project)
  if (existing != nil) return existing
  const services = createServices(project)
  servicesByProject.set(project, services)
  return services
}

function createServices(project: Project): ProjectServices {
  const { settings, surfaces, entityStorage } = project
  // The only place that gives out a writable project content
  const content = project.content as InternalProjectContent
  const worldPresentation = new WorldPresentation(settings, surfaces, content, entityStorage)
  const mutator = new ProjectMutator(content, worldPresentation)
  const worldEdits = new WorldEdits(mutator, worldPresentation, settings)
  const playerEdits = new PlayerEdits(project.id, settings, mutator, worldPresentation, worldEdits)
  return { worldEdits, playerEdits, mutator, worldPresentation }
}
