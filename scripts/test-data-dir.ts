// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import * as fsp from "fs/promises"
import * as path from "path"
import { modName, repoRoot } from "./create-migration-save.js"

const mainDataDir = path.join(repoRoot, "factorio-test-data-dir")

/**
 * Factorio processes that run at the same time each need their own data directory.
 * Reuses the mods already downloaded to the main one.
 */
export async function setUpTestDataDir(name: string): Promise<string> {
  const dataDir = path.join(mainDataDir, "test-runs", name)
  await fsp.rm(dataDir, { recursive: true, force: true })
  await fsp.mkdir(dataDir, { recursive: true })

  const mainMods = path.join(mainDataDir, "mods")
  await fsp.mkdir(mainMods, { recursive: true })
  // A test run using the main data directory may be changing these
  const changedByTestRun = new Set([modName, "mod-list.json", "mod-settings.dat"])
  const filter = (source: string) => !changedByTestRun.has(path.basename(source)) && !source.endsWith(".tmp")
  await fsp.cp(mainMods, path.join(dataDir, "mods"), { recursive: true, filter })
  return dataDir
}
