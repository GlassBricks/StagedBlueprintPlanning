// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import * as crypto from "crypto"
import * as fsp from "fs/promises"
import * as path from "path"
import { repoRoot, runBin } from "./create-migration-save.js"
import { setUpTestDataDir } from "./test-data-dir.js"

const maxSeed = 2 ** 31
const seedFile = path.join(repoRoot, "src/test/integration/fuzz-seed.lua")

const [seedArg] = process.argv.slice(2)
const seed = seedArg === undefined ? crypto.randomInt(1, maxSeed) : Number(seedArg)
if (!Number.isInteger(seed) || seed < 1 || seed >= maxSeed) {
  throw new Error(`The seed must be an integer from 1 to ${maxSeed - 1}, got "${seedArg}"`)
}

console.log(`Seed: ${seed}. To run the same tests again: bun run test:fuzz ${seed}`)
const dataDir = await setUpTestDataDir("fuzz")
await fsp.writeFile(seedFile, `return ${seed}\n`)
try {
  // Setting the blacklist replaces the one in test-init.ts, which includes "fuzz"
  const tagArgs = ["--tag-whitelist", "fuzz", "--tag-blacklist", "migration"]
  runBin("factorio-test", ["run", ...tagArgs, "--data-directory", dataDir, "--no-output-file"])
} finally {
  await fsp.rm(seedFile)
}
