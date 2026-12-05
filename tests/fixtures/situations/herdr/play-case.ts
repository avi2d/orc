import { copyFile, cp, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { withFixtureHome } from "../home"
import { readFixture } from "../read"
import { fixtureDispatch } from "../seed-config"
import { dispatchMachines } from "../settings"
import { buildFixtureApp } from "./app-build"
import { decodeFrame, type Frame, type ThemeResult } from "./case-result"
import { captureLanding, themes, type Theme } from "./captures"
import { fixtureLab, runInLab, type FixtureLab } from "./lab"
import { nativeStarts } from "./native-cases"
import { caseId, evidenceName } from "./pilot"
import reply from "../replies/thread-late.json" with { type: "json" }

const driver = async () => {
  const { success, outputs } = await Bun.build({
    entrypoints: [join(import.meta.dir, "case-driver.ts")],
    format: "esm", target: "bun", minify: true
  })
  const output = outputs.at(0)
  if (!success || output === undefined) throw new Error("Could not build the native case driver.")
  return output
}

type Start = ReturnType<typeof nativeStarts>[number]

const setup = async (home: string, theme: Theme, script: Blob, id: string, start: Start) => {
  const { situation, stage, offset } = start
  const landing = start.driver === "visual" ? start.landing ?? "chat" : "chat"
  const settingsFromDisk = start.driver === "visual" &&
    start.steps.some(step => step.some(({ input }) => input.kind === "refreshSettings"))
  await buildFixtureApp(home, situation, stage, theme, await readFixture(home, situation, stage), captureLanding(situation, landing), settingsFromDisk)
  const appHome = join(home, ".config/herdr-app")
  if (settingsFromDisk) {
    const { outputs } = await Bun.build({ entrypoints: [join(import.meta.dir, "settings-reader.ts")], target: "bun" })
    const reader = outputs.at(0)
    if (reader === undefined) throw new Error("Could not build the Settings reader.")
    await Promise.all([
      cp(join(home, ".orc"), join(appHome, "settings-home"), { recursive: true }),
      Bun.write(join(appHome, "settings-reader.js"), reader),
      Bun.write(join(appHome, "dispatch-after.json"), JSON.stringify(fixtureDispatch(dispatchMachines("after"))))
    ])
  }
  await Promise.all([
    Bun.write(join(appHome, "case-driver.js"), script),
    Bun.write(join(appHome, "reply.json"), JSON.stringify(reply)),
    Bun.write(join(appHome, "case-id"), id),
    Bun.write(join(appHome, "case-offset"), String(offset))
  ])
}

const collect = async (directory: string, output: string, theme: Theme, { offset, steps }: Start): Promise<Frame[]> => {
  const frames: Frame[] = []
  for (const [index, actions] of steps.entries()) {
    const step = offset + index + 1
    for (const frame of actions.keys()) {
      const name = evidenceName(step, frame + 1, theme)
      const receipt = Bun.file(join(directory, name.replace(/\.png$/, ".json")))
      if (!(await receipt.exists())) return frames
      const reading = decodeFrame(await receipt.text())
      if (reading.step !== step || reading.frame !== frame + 1) throw new Error("The native driver mislabeled a frame.")
      await copyFile(join(directory, name), join(output, name))
      frames.push(reading)
      console.log(name)
    }
  }
  return frames
}

const runStart = async (
  lab: FixtureLab, theme: Theme, output: string, script: Blob, id: string, mode: "case" | "reject", start: Start
): Promise<ThemeResult> => withFixtureHome(async (home) => {
  await setup(home, theme, script, id, start)
  let outcome: ThemeResult["outcome"] = "passed"
  try {
    await runInLab(lab, home, [process.execPath, "--no-env-file", join(import.meta.dir, "linux-frame.ts"), home, lab.session, theme, mode], true)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    outcome = "launcher-failed"
  }
  const frames = await collect(join(home, "capture"), output, theme, start)
  if (frames.some(({ checks }) => checks.some(({ passed }) => !passed))) outcome = "assertion-failed"
  if (outcome === "passed" && frames.length !== start.steps.reduce((sum, step) => sum + step.length, 0)) throw new Error("The native driver omitted a frame.")
  return { theme, frames, outcome }
})

const runStarts = async (
  lab: FixtureLab, theme: Theme, output: string, script: Blob, id: string, mode: "case" | "reject", starts: readonly Start[]
): Promise<ThemeResult> => {
  const frames: Frame[] = []
  let outcome: ThemeResult["outcome"] = "passed"
  for (const start of starts) {
    const reading = await runStart(lab, theme, output, script, id, mode, start)
    frames.push(...reading.frames)
    outcome = reading.outcome
    if (outcome !== "passed") break
  }
  return { theme, frames, outcome }
}

export const playCase = async (id: string, flags: readonly string[]): Promise<void> => {
  if (process.platform !== "linux") throw new Error("Native fixture cases need the private Linux scratch App.")
  const starts = nativeStarts(id)
  const { values } = parseArgs({ args: [...flags], options: { output: { type: "string" }, "reject-wrong-assertion": { type: "boolean" } } })
  if (values["reject-wrong-assertion"] && id !== caseId) throw new Error("The negative control is defined only for " + caseId + ".")
  const output = values.output
  if (output === undefined) throw new Error("Pass --output with the path of a new directory.")
  const lab = await fixtureLab()
  const script = await driver()
  await mkdir(output)
  const mode = values["reject-wrong-assertion"] === true ? "reject" : "case"
  const readings: ThemeResult[] = []
  for (const theme of themes) {
    const reading = await runStarts(lab, theme, output, script, id, mode, starts)
    readings.push(reading)
    console.log((mode === "reject" ? id + " negative control" : id) + " " + theme + ": " + reading.outcome)
  }
  await Bun.write(join(output, "result.json"), JSON.stringify({ caseId: id, themes: readings }, null, 2) + "\n")
  if (readings.some(({ outcome }) => outcome !== "passed")) process.exitCode = 1
}
