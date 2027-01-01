// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import * as fsp from "fs/promises"
import * as path from "path"
import semver from "semver"
import type { FixturePart } from "../src/test/migration/fixture-part.js"
import { ensureFixtureSave, repoRoot, runBin } from "./create-migration-save.js"

/** The releases that can create this state, relevant for migration testing. No limit if absent. */
interface ReleaseRange {
  first?: string
  last?: string
}

/** Each `last` is the last release before a migration. */
const parts: Record<FixturePart, ReleaseRange> = {
  trains: { last: "2.15.4" },
  general: {},
  remnants: { last: "2.16.1" },
  stagedData: { last: "2.16.1" },
  trainCouplings: { last: "2.16.1" },
  mergedStage: { last: "2.16.1" },
  missingHighlights: { last: "2.16.1" },
  filteredMove: { last: "2.16.1" },
  nilValues: { last: "2.16.1" },
  player: {},
  oldUndoItem: { last: "2.16.1" },
}

function getParts(version: string): FixturePart[] {
  const names = Object.keys(parts) as FixturePart[]
  return names.filter((name) => {
    const { first, last } = parts[name]
    return (!first || semver.gte(version, first)) && (!last || semver.lte(version, last))
  })
}

async function getLatestRelease(): Promise<string> {
  const changelog = await fsp.readFile(path.join(repoRoot, "src/changelog.txt"), "utf8")
  const release = /^Version: (\S+)\r?\nDate: \d/m.exec(changelog)
  if (!release) throw new Error("No released version found in src/changelog.txt")
  return release[1]
}

async function testMigrationFrom(version: string): Promise<void> {
  const versionParts = getParts(version)
  const save = await ensureFixtureSave(version, versionParts)
  console.log(`\nTesting migration from ${version}: ${versionParts.join(", ")}`)
  // Setting the blacklist replaces the one in test-init.ts, which includes "migration"
  const tagArgs = ["--tag-whitelist", "migration", "--tag-blacklist", "fuzz"]
  runBin("factorio-test", ["run", ...tagArgs, "--no-output-file", "--save", save])
}

async function getVersionsToTest(): Promise<string[]> {
  const lastVersions = Object.values(parts).flatMap(({ last }) => last ?? [])
  return [...new Set([...lastVersions, await getLatestRelease()])].sort(semver.compare)
}

const requestedVersions = process.argv.slice(2)
const versions = requestedVersions.length > 0 ? requestedVersions : await getVersionsToTest()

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
