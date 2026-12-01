import { copyFile, mkdtemp, writeFile } from "node:fs/promises"
import { constants } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseArgs } from "node:util"
import orc from "../../../../packages/run/package.json" with { type: "json" }
import { buildFixtureApp } from "./app-build"
import { withFixtureHome } from "../home"
import { isSituationId, situations, stages, type Stage, type SituationId } from "../manifest"
import { landings, themes, type Theme } from "./captures"
import { fitsNativeSockets, nativeTools, openNative } from "./native"
import { readFixture } from "../read"

const usage = [
  "bun run fixtures list",
  "bun run fixtures open <case> [--stage before|after] [--theme graphite|paper]",
  "bun run fixtures capture <case> [--stage before|after] [--themes graphite,paper] [--output <directory>]"
].join("\n")

const arg = <A extends string>(values: ReadonlyArray<A>, word: string): A => {
  const parsed = values.find((value) => value === word)
  if (parsed === undefined) throw new Error("Expected one of " + values.join(", ") + ", got: " + word)
  return parsed
}

const pngSize = async (file: string) => {
  const bytes = new DataView(await Bun.file(file).slice(0, 24).arrayBuffer())
  if (bytes.byteLength !== 24 || bytes.getUint32(0) !== 0x89504e47 || bytes.getUint32(12) !== 0x49484452) {
    throw new Error("The App did not write a PNG.")
  }
  return { width: bytes.getUint32(16), height: bytes.getUint32(20) }
}

const captureFacts = async (bundle: string) => {
  const version = Bun.spawnSync(["/usr/bin/plutil", "-extract", "CFBundleShortVersionString", "raw", "-o", "-", join(bundle, "Contents/Info.plist")])
  if (version.exitCode !== 0) throw new Error("Cannot read the Herdr App version.")
  return { herdrApp: version.stdout.toString().trim(), orc: orc.version }
}

const show = async (
  id: SituationId, stage: Stage, theme: Theme, output: string | null, tools: Awaited<ReturnType<typeof nativeTools>>
): Promise<void> => withFixtureHome(async (home) => {
  const { clock } = situations[id]
  const landing = landings[id]
  await buildFixtureApp(home, id, stage, theme, await readFixture(home, id, stage))
  await openNative(home, tools, output !== null)
  if (output === null) return
  const base = join(output, [id, stage, landing.view, theme].join("--"))
  const picture = join(home, "shot.png")
  const viewport = await pngSize(picture)
  const versions = await captureFacts(tools.bundle)
  await copyFile(picture, base + ".png", constants.COPYFILE_EXCL)
  await writeFile(base + ".json", JSON.stringify({ id, stage, theme, clock, viewport, landing, versions }, null, 2) + "\n", { flag: "wx" })
  console.log(base + ".png")
}, process.env, fitsNativeSockets)

const main = async (): Promise<void> => {
  const args = process.argv.slice(2)
  if (args[0] === "--") args.shift()
  const command = args.at(0)
  const id = args.at(1)
  const flags = args.slice(2)
  if (command === "list" && id === undefined) {
    for (const [key, { title, focus }] of Object.entries(situations)) console.log(`${key}\t${title}\t${focus}`)
    return
  }
  if (command === "--help" && id === undefined) {
    console.log(usage)
    return
  }
  if ((command !== "open" && command !== "capture") || id === undefined || !isSituationId(id)) throw new Error(usage)
  const stageOption = { type: "string" } as const
  if (command === "open") {
    const { values } = parseArgs({ args: flags, options: { stage: stageOption, theme: { type: "string" } } })
    const stage = arg(stages, values.stage ?? situations[id].focus)
    const theme = arg(themes, values.theme ?? "graphite")
    await show(id, stage, theme, null, await nativeTools())
    return
  }
  const { values } = parseArgs({
    args: flags, options: { stage: stageOption, themes: { type: "string" }, output: { type: "string" } }
  })
  const stage = arg(stages, values.stage ?? situations[id].focus)
  const chosen = (values.themes ?? themes.join(",")).split(",").map((theme) => arg(themes, theme))
  if (new Set(chosen).size !== chosen.length) throw new Error("Name each theme once.")
  const tools = await nativeTools()
  const output = values.output ?? await mkdtemp(join(tmpdir(), "orc-captures-"))
  for (const theme of chosen) await show(id, stage, theme, output, tools)
}

if (import.meta.main) await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
