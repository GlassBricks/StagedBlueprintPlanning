// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import * as fsp from "fs/promises"
import * as path from "path"
import { ensureFixtureSave, repoRoot, runBin } from "./migration-release.js"

/** Besides the latest release: the last release before each storage change. See agent-docs/Migrations.md. */
const olderVersions = ["2.15.0", "2.16.1"]

async function getLatestRelease(): Promise<string> {
  const changelog = await fsp.readFile(path.join(repoRoot, "src/changelog.txt"), "utf8")
  const release = /^Version: (\S+)\r?\nDate: \d/m.exec(changelog)
  if (!release) throw new Error("No released version found in src/changelog.txt")
  return release[1]
}

async function testMigrationFrom(version: string): Promise<void> {
  const save = await ensureFixtureSave(version)
  console.log(`\nTesting migration from ${version}`)
  runBin("factorio-test", ["run", "--config", "factorio-test.migration.json", "--save", save])
}

const requestedVersions = process.argv.slice(2)
const versions =
  requestedVersions.length > 0 ? requestedVersions : [...new Set([...olderVersions, await getLatestRelease()])]

const failedVersions: string[] = []
for (const version of versions) {
  try {
    await testMigrationFrom(version)
  } catch (e) {
    console.error(e instanceof Error ? e.message : e)
    failedVersions.push(version)
  }
}
if (failedVersions.length > 0) {
  console.error(`\nMigration tests failed for: ${failedVersions.join(", ")}`)
  process.exit(1)
}
