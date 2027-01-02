// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { setupEntityIntegrationTest } from "./integration-test-util"
import { RandomChanges } from "./random-changes"

const ctx = setupEntityIntegrationTest(4)

tags("random")
describe("random changes", () => {
  test.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])("part %d", (part) => {
    new RandomChanges(ctx, 1000 * part).run(100)
  })
})

/** Set by `scripts/run-fuzz-tests.ts`, as Factorio has no randomness that differs between runs. */
function readFuzzSeed(): number {
  const [hasSeed, seed] = pcall(() => require("@NoResolution:test.integration.fuzz-seed") as number)
  return hasSeed ? seed : 1
}

tags("fuzz")
describe("fuzz", () => {
  const firstSeed = readFuzzSeed()
  log(`Fuzz seed: ${firstSeed}`)
  // Many short tests, as the test runner stops after 15 seconds without output.
  for (const part of $range(1, 200)) {
    test(`part ${part}`, () => {
      // Seeds that are close together give the same random numbers.
      new RandomChanges(ctx, firstSeed + 1000 * part).run(60)
    })
  }
})
