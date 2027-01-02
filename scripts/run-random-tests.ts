// SPDX-FileCopyrightText: 2027 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import { runBin } from "./create-migration-save.js"
import { setUpTestDataDir } from "./test-data-dir.js"

const dataDir = await setUpTestDataDir("random")
const tagArgs = ["--tag-whitelist", "random", "--tag-blacklist", "migration", "fuzz"]
runBin("factorio-test", ["run", ...tagArgs, "--data-directory", dataDir, "--no-output-file"])
