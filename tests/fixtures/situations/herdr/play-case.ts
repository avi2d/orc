import { copyFile, mkdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { parseArgs } from "node:util"
import orc from "../../../../packages/run/package.json" with { type: "json" }
import { situations, type SituationId } from "../manifest"
import { withFixtureHome } from "../home"
import { readFixture } from "../read"
import { buildFixtureApp } from "./app-build"
import { loadCases } from "./case-catalog"
import { decodeAssertionFailure, decodeVersions, evidenceName, type CaseResult, type Outcome, type ThemeResult } from "./case-result"
import type { NativeCase, SavedExchange } from "./case-schema"
import { captureLanding, themes, type Theme } from "./captures"
import { fixtureLab, runInLab, type FixtureLab } from "./lab"

type LoadedCase = Awaited<ReturnType<typeof loadCases>>[number]
const frame = join(import.meta.dir, "linux-frame.ts")

const driver = async () => {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "case-driver.ts")],
    format: "esm", target: "bun", minify: true
  })
  if (!built.success || built.outputs[0] === undefined) throw new Error("Could not build the native case driver.")
  return built.outputs[0]
}

const setup = async (home: string, test: NativeCase, situation: SituationId, reply: SavedExchange, theme: Theme, script: Blob) => {
  const { stage } = test.preconditions
  const landing = captureLanding(situation, "chat")
  await buildFixtureApp(home, situation, stage, theme, await readFixture(home, situation, stage), landing)
  const appHome = join(home, ".config/herdr-app")
  await Promise.all([
    Bun.write(join(appHome, "case-driver.js"), script),
    Bun.write(join(appHome, "case.json"), JSON.stringify(test)),
    Bun.write(join(appHome, "reply.json"), JSON.stringify(reply))
  ])
}

const runTheme = async (
  lab: FixtureLab, loaded: LoadedCase, theme: Theme, output: string, script: Blob
): Promise<ThemeResult> => withFixtureHome(async (home) => {
  const captures: string[] = []
  const { test, situation, reply, checkpoints } = loaded
  const captureDir = join(home, "capture")
  const run = async (): Promise<Outcome> => {
    try {
      await setup(home, test, situation, reply, theme, script)
      await runInLab(lab, home, [process.execPath, "--no-env-file", frame, home, lab.session, theme, "case"], true)
      return { outcome: "passed" }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
      const receipt = Bun.file(join(captureDir, "assertion.json"))
      if (await receipt.exists()) return { outcome: "assertion-failed", failure: decodeAssertionFailure(await receipt.text()) }
      return { outcome: "launcher-failed" }
    }
  }
  const result = await run()
  const names = result.outcome === "assertion-failed" ? [...checkpoints, "failure"] : checkpoints
  for (const checkpoint of names) {
    const source = join(captureDir, checkpoint + ".png")
    if (!(await Bun.file(source).exists())) continue
    const file = evidenceName(checkpoint, theme)
    await copyFile(source, join(output, file))
    captures.push(checkpoint)
    const versions = decodeVersions(await readFile(join(captureDir, "versions.json"), "utf8"))
    const metadata = {
      caseId: test.id, checkpoint, theme, situation, stage: test.preconditions.stage,
      clock: situations[situation].clock, viewport: { width: 1400, height: 900 },
      versions: { ...versions, orc: orc.version }, outcome: result.outcome
    }
    await Bun.write(join(output, file.replace(/\.png$/, ".json")), JSON.stringify(metadata, null, 2) + "\n")
    console.log(file)
  }
  for (const checkpoint of checkpoints.filter((name) => !captures.includes(name))) {
    console.log(checkpoint + "--" + theme + ": Not captured (" + result.outcome + ")")
  }
  if (result.outcome === "passed" && checkpoints.some((name) => !captures.includes(name))) {
    throw new Error("The native driver omitted a checkpoint.")
  }
  return { theme, captures, result }
})

export const playCase = async (id: string, flags: readonly string[]): Promise<void> => {
  if (process.platform !== "linux") throw new Error("Native fixture cases need the private Linux scratch App.")
  const { values } = parseArgs({ args: [...flags], options: { cases: { type: "string" }, output: { type: "string" } } })
  const output = values.output
  if (output === undefined) throw new Error("Pass --output with the path of a new directory.")
  const loaded = (await loadCases(values.cases)).find(({ test }) => test.id === id)
  if (loaded === undefined) throw new Error("No native case with that ID.")
  const lab = await fixtureLab()
  const script = await driver()
  await mkdir(output)
  const readings: ThemeResult[] = []
  for (const theme of themes) {
    const reading = await runTheme(lab, loaded, theme, output, script)
    readings.push(reading)
    console.log(id + " " + theme + ": " + reading.result.outcome)
  }
  const result = { caseId: id, qaseId: loaded.test.qaseId, themes: readings } satisfies CaseResult
  await Bun.write(join(output, "result.json"), JSON.stringify(result, null, 2) + "\n")
  if (readings.some(({ result }) => result.outcome !== "passed")) process.exitCode = 1
}
