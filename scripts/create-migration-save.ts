// SPDX-FileCopyrightText: 2026 GlassBricks
//
// SPDX-License-Identifier: LGPL-3.0-or-later

import * as child_process from "child_process"
import * as crypto from "crypto"
import * as dgram from "dgram"
import { once } from "events"
import { autoDetectFactorioPath, getFactorioVersion, getHeadlessSavePath } from "factorio-test-cli/factorio-process.js"
import { readDataPath } from "factorio-test-cli/factorio-setup.js"
import * as fs from "fs"
import * as fsp from "fs/promises"
import * as path from "path"
import * as readline from "readline"
import { fileURLToPath } from "url"

export const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")

export const modName = "bp100"
export const binDir = path.join(repoRoot, "node_modules/.bin")
const cacheDir = path.join(repoRoot, "factorio-test-data-dir/migration")
const downloadsDir = path.join(cacheDir, "downloads")
const savesDir = path.join(cacheDir, "saves")

const fixtureModule = "test/migration/fixture"
const compiledFixture = path.join(cacheDir, "fixture", `${fixtureModule}.lua`)

const serverTimeoutMs = 60_000

// Shipped releases ignore errors when loading test-init, so rethrow them from the command instead.
const testInitLua = `
local success, result = xpcall(require, debug.traceback, "test.migration.fixture")
if not success then
  commands.add_command("create-migration-fixture", "", function() error(result) end)
end
`

interface ModSet {
  /** Mods from the mod portal, at their locked versions. */
  portal: Record<string, string>
  builtin: string[]
}

export function run(command: string, args: string[], cwd: string = repoRoot): void {
  const { status, error } = child_process.spawnSync(command, args, { cwd, stdio: "inherit" })
  if (error) throw error
  if (status !== 0) throw new Error(`${path.basename(command)} ${args.join(" ")} failed (exit code ${status})`)
}

export function runBin(name: string, args: string[], cwd?: string): void {
  run(path.join(binDir, name), args, cwd)
}

async function readJson<T>(fileName: string): Promise<T> {
  return JSON.parse(await fsp.readFile(path.join(repoRoot, fileName), "utf8")) as T
}

async function readModSet(): Promise<ModSet> {
  const { mods } = await readJson<{ mods: string[] }>("factorio-test.json")
  const { mods: portal } = await readJson<{ mods: Record<string, string> }>("factorio-test.lock.json")
  const names = mods.map((spec) => spec.split(" ")[0])
  return { portal, builtin: names.filter((name) => !(name in portal)) }
}

async function hashInputs(mods: ModSet, factorioVersion: string, parts: readonly string[]): Promise<string> {
  const fixtureSource = await fsp.readFile(path.join(repoRoot, "src", `${fixtureModule}.ts`), "utf8")
  return crypto
    .createHash("sha256")
    .update(JSON.stringify([fixtureSource, testInitLua, mods, factorioVersion, parts]))
    .digest("hex")
    .slice(0, 12)
}

/** Uses its own working directory, so that it ignores this repo's test config and lock file. */
async function downloadMods(mods: Record<string, string>): Promise<void> {
  await fsp.mkdir(downloadsDir, { recursive: true })
  const specs = Object.entries(mods).map(([name, version]) => `${name} = ${version}`)
  const args = ["mods", "install", "--data-directory", downloadsDir, "--no-frozen-lockfile", "--mods", ...specs]
  runBin("factorio-test", args, downloadsDir)
}

async function setUpServer(serverDir: string, version: string, mods: ModSet): Promise<void> {
  const downloadedMods = path.join(downloadsDir, "mods")
  const modsDir = path.join(serverDir, "mods")
  await fsp.rm(serverDir, { recursive: true, force: true })
  await fsp.mkdir(modsDir, { recursive: true })
  await fsp.mkdir(path.join(serverDir, "saves"))

  for (const [name, modVersion] of Object.entries(mods.portal)) {
    const zipName = `${name}_${modVersion}.zip`
    await fsp.copyFile(path.join(downloadedMods, zipName), path.join(modsDir, zipName))
  }
  const release = `${modName}_${version}`
  run("unzip", ["-q", path.join(downloadedMods, `${release}.zip`), "-d", modsDir])
  const injectedFixture = path.join(modsDir, release, `${fixtureModule}.lua`)
  await fsp.mkdir(path.dirname(injectedFixture), { recursive: true })
  await fsp.copyFile(compiledFixture, injectedFixture)
  await fsp.writeFile(path.join(modsDir, release, "test/test-init.lua"), testInitLua)

  const enabledMods = ["base", ...mods.builtin, ...Object.keys(mods.portal), modName]
  const modList = { mods: enabledMods.map((name) => ({ name, enabled: true })) }
  await fsp.writeFile(path.join(modsDir, "mod-list.json"), JSON.stringify(modList))

  const config = `[path]
read-data=${readDataPath()}
write-data=${serverDir}
[other]
enable-crash-log-uploading=false
`
  await fsp.writeFile(path.join(serverDir, "config.ini"), config)
  const serverSettings = {
    name: "migration-fixture",
    description: "",
    visibility: { public: false, lan: false },
    require_user_verification: false,
    // Keeps the game paused, as no player is connected: every save is made at the same tick.
    auto_pause: true,
    autosave_interval: 0,
  }
  await fsp.writeFile(path.join(serverDir, "server-settings.json"), JSON.stringify(serverSettings))
  await fsp.copyFile(getHeadlessSavePath(), path.join(serverDir, "start.zip"))
}

async function findFreePort(): Promise<number> {
  const socket = dgram.createSocket("udp4")
  socket.bind(0, "127.0.0.1")
  await once(socket, "listening")
  const { port } = socket.address()
  socket.close()
  return port
}

function isErrorLine(line: string): boolean {
  return /^\s*\d+\.\d{3} Error /.test(line) || line.includes("Protected action: unexpected error")
}

async function runServer(factorioPath: string, serverDir: string, parts: readonly string[]): Promise<void> {
  const inServerDir = (file: string) => path.join(serverDir, file)
  const args = [
    ...["--start-server", inServerDir("start.zip"), "--server-settings", inServerDir("server-settings.json")],
    ...["--bind", "127.0.0.1", "--port", String(await findFreePort())],
    ...["--mod-directory", inServerDir("mods"), "--config", inServerDir("config.ini"), "--disable-audio"],
  ]
  const server = child_process.spawn(factorioPath, args, { stdio: ["pipe", "pipe", "inherit"] })
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    server.kill("SIGKILL")
  }, serverTimeoutMs)

  const steps = [
    { waitFor: "to(InGame)", send: `/create-migration-fixture ${parts.join(" ")}` },
    { waitFor: "Saving finished", send: "/quit" },
  ]
  const output: string[] = []
  for await (const line of readline.createInterface({ input: server.stdout })) {
    output.push(line)
    if (steps.length === 0 || !line.includes(steps[0].waitFor)) continue
    server.stdin.write(`${steps.shift()!.send}\n`)
  }
  clearTimeout(timeout)

  const errorIndex = output.findIndex(isErrorLine)
  if (errorIndex === -1 && steps.length === 0) return
  const reason = timedOut ? `timed out after ${serverTimeoutMs / 1000}s` : "failed"
  const shownOutput = errorIndex === -1 ? output.slice(-20) : output.slice(errorIndex, errorIndex + 15)
  throw new Error(`Creating the migration fixture ${reason}:\n${shownOutput.join("\n")}`)
}

/** Returns a save with these fixture parts, made by an old release of this mod. Creates it if it is not cached. */
export async function ensureFixtureSave(version: string, parts: readonly string[]): Promise<string> {
  const factorioPath = autoDetectFactorioPath()
  const mods = await readModSet()
  const hash = await hashInputs(mods, await getFactorioVersion(factorioPath), parts)
  const save = path.join(savesDir, `${version}-${hash}.zip`)
  if (fs.existsSync(save)) return save

  console.log(`Creating save with ${modName} ${version}...`)
  await downloadMods({ ...mods.portal, [modName]: version })
  runBin("tstl", ["-p", "tsconfig-migration-fixture.json"])

  const serverDir = path.join(cacheDir, "servers", version)
  await setUpServer(serverDir, version, mods)
  await runServer(factorioPath, serverDir, parts)

  await fsp.mkdir(savesDir, { recursive: true })
  await fsp.rename(path.join(serverDir, "saves/migration-fixture.zip"), save)
  return save
}
