import { copyFile, mkdtemp, readFile, writeFile } from "node:fs/promises"
import { constants } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseArgs } from "node:util"
import orc from "../../../../packages/run/package.json" with { type: "json" }
import { buildFixtureApp } from "./app-build"
import { withFixtureHome } from "../home"
import { fixtureLab, runInLab } from "./lab"
import { isSituationId, situations, stages, type Stage, type SituationId } from "../manifest"
import { captureLanding, landingOptions, themes, type Landing, type Theme } from "./captures"
import { fitsNativeSockets, nativeTools, openNative } from "./native"
import { readFixture } from "../read"
import { nativeCaseIds } from "./native-cases"

const usage = [
  "bun run fixtures list",
  "bun run fixtures cases",
  "bun run fixtures case <Qase case ID> --output <new-directory>",
  "bun run fixtures open <case> [--stage before|after] [--theme graphite|paper]",
  `bun run fixtures capture <case> [--stage before|after] [--themes graphite,paper] [--landing ${landingOptions.join("|")}] [--output <directory>]`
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

type Render = (home: string, theme: Theme) => Promise<string>

const renderer = async (command: "open" | "capture"): Promise<Render> => {
  if (process.platform === "linux") {
    if (command === "open") throw new Error("Opening a fixture needs macOS. On Linux, use ‘fixtures capture’.")
    const lab = await fixtureLab()
    const frame = join(import.meta.dir, "linux-frame.ts")
    return async (home, theme) => {
      await runInLab(lab, home, [process.execPath, "--no-env-file", frame, home, lab.session, theme], true)
      return readFile(join(home, "app-version"), "utf8")
    }
  }
  const tools = await nativeTools()
  const lab = await fixtureLab()
  return async (home) => {
    await openNative(home, tools, lab, command === "capture")
    return tools.version
  }
}

const show = async (
  id: SituationId, stage: Stage, theme: Theme, output: string | null, render: Render, landing: Landing = captureLanding(id, undefined)
): Promise<void> => withFixtureHome(async (home) => {
  const { clock } = situations[id]
  await buildFixtureApp(home, id, stage, theme, await readFixture(home, id, stage), landing)
  const herdrApp = await render(home, theme)
  if (output === null) return
  const base = join(output, [id, stage, landing.view, theme].join("--"))
  const picture = join(home, "shot.png")
  const viewport = await pngSize(picture)
  const versions = { herdrApp, orc: orc.version }
  await copyFile(picture, base + ".png", constants.COPYFILE_EXCL)
  await writeFile(base + ".json", JSON.stringify({ id, stage, theme, clock, viewport, landing, versions }, null, 2) + "\n", { flag: "wx" })
  console.log(base + ".png")
}, process.env, process.platform === "darwin" ? fitsNativeSockets : undefined)

const listing = (command: string | undefined): readonly string[] | null => {
  switch (command) {
    case "list": return Object.entries(situations).map(([key, { title, focus }]) => `${key}\t${title}\t${focus}`)
    case "cases": return nativeCaseIds
    case "--help": return [usage]
    case undefined:
    default: return null
  }
}

const main = async (): Promise<void> => {
  const args = process.argv.slice(2)
  if (args[0] === "--") args.shift()
  const command = args.at(0)
  const id = args.at(1)
  const flags = args.slice(2)
  const lines = id === undefined ? listing(command) : null
  if (lines !== null) {
    for (const line of lines) console.log(line)
    return
  }
  if (command === "case" && id !== undefined) {
    const { playCase } = await import("./play-case")
    await playCase(id, flags)
    return
  }
  if ((command !== "open" && command !== "capture") || id === undefined || !isSituationId(id)) throw new Error(usage)
  const stageOption = { type: "string" } as const
  if (command === "open") {
    const { values } = parseArgs({ args: flags, options: { stage: stageOption, theme: { type: "string" } } })
    const stage = arg(stages, values.stage ?? situations[id].focus)
    const theme = arg(themes, values.theme ?? "graphite")
    await show(id, stage, theme, null, await renderer(command))
    return
  }
  const { values } = parseArgs({
    args: flags, options: { stage: stageOption, themes: { type: "string" }, landing: { type: "string" }, output: { type: "string" } }
  })
  const stage = arg(stages, values.stage ?? situations[id].focus)
  const chosen = (values.themes ?? themes.join(",")).split(",").map((theme) => arg(themes, theme))
  if (new Set(chosen).size !== chosen.length) throw new Error("Name each theme once.")
  const landing = captureLanding(id, values.landing)
  const render = await renderer(command)
  const output = values.output ?? await mkdtemp(join(tmpdir(), "orc-captures-"))
  for (const theme of chosen) await show(id, stage, theme, output, render, landing)
}

if (import.meta.main) await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
