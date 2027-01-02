// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { execFile } from "child_process"
import * as fsp from "fs/promises"
import * as path from "path"
import semver from "semver"
import { promisify } from "util"
import type { FixturePart } from "../src/test/migration/fixture-part.js"
import { binDir, ensureFixtureSave, repoRoot } from "./create-migration-save.js"
import { setUpTestDataDir } from "./test-data-dir.js"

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
  runningTask: {},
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

async function testMigrationFrom(version: string, save: string): Promise<void> {
  const dataDir = await setUpTestDataDir(`migration-${version}`)
  // Setting the blacklist replaces the one in test-init.ts, which includes "migration"
  const tagArgs = ["--tag-whitelist", "migration", "--tag-blacklist", "fuzz"]
  const args = ["run", ...tagArgs, "--data-directory", dataDir, "--no-output-file", "--save", save]

  const title = `\nTesting migration from ${version}: ${getParts(version).join(", ")}`
  const testRun = promisify(execFile)(path.join(binDir, "factorio-test"), args, {
    cwd: repoRoot,
    maxBuffer: Infinity,
  })
  try {
    const { stdout, stderr } = await testRun
    console.log(`${title}\n${stdout}${stderr}`)
  } catch (e) {
    const { stdout = "", stderr = "" } = e as { stdout?: string; stderr?: string }
    console.error(`${title}\n${stdout}${stderr}`)
    throw new Error(`Migration tests from ${version} failed`, { cause: e })
  }
}

async function getVersionsToTest(): Promise<string[]> {
  const lastVersions = Object.values(parts).flatMap(({ last }) => last ?? [])
  return [...new Set([...lastVersions, await getLatestRelease()])].sort(semver.compare)
}

const requestedVersions = process.argv.slice(2)
const versions = requestedVersions.length > 0 ? requestedVersions : await getVersionsToTest()

const failedVersions: string[] = []
function recordFailure(version: string, error: unknown): void {
  console.error(error instanceof Error ? error.message : error)
  failedVersions.push(version)
}

// One at a time: creating a save uses shared download and compile directories
const saves = new Map<string, string>()
for (const version of versions) {
  try {
    saves.set(version, await ensureFixtureSave(version, getParts(version)))
  } catch (e) {
    recordFailure(version, e)
  }
}

await Promise.all(
  [...saves].map(([version, save]) => testMigrationFrom(version, save).catch((e) => recordFailure(version, e))),
)

if (failedVersions.length > 0) {
  console.error(`\nMigration tests failed for: ${failedVersions.join(", ")}`)
  process.exit(1)
}
