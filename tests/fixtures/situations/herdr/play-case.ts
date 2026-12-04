import { copyFile, mkdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { situations } from "../manifest"
import { withFixtureHome } from "../home"
import { readFixture } from "../read"
import { buildFixtureApp } from "./app-build"
import { decodeFrame, type Frame, type ThemeResult } from "./case-result"
import { decodeReply } from "./case-schema"
import { captureLanding, themes, type Theme } from "./captures"
import { fixtureLab, runInLab, type FixtureLab } from "./lab"
import { caseId, evidenceName, pilotSteps, situation, stage } from "./pilot"

const driver = async () => {
  const { success, outputs } = await Bun.build({
    entrypoints: [join(import.meta.dir, "case-driver.ts")],
    format: "esm", target: "bun", minify: true
  })
  const output = outputs.at(0)
  if (!success || output === undefined) throw new Error("Could not build the native case driver.")
  return output
}

const setup = async (home: string, theme: Theme, script: Blob) => {
  const reply = decodeReply(await readFile(join(import.meta.dir, "../replies", situations[situation].replies), "utf8"))
  await buildFixtureApp(home, situation, stage, theme, await readFixture(home, situation, stage), captureLanding(situation, "chat"))
  const appHome = join(home, ".config/herdr-app")
  await Promise.all([
    Bun.write(join(appHome, "case-driver.js"), script),
    Bun.write(join(appHome, "reply.json"), JSON.stringify(reply))
  ])
}

const collect = async (directory: string, output: string, theme: Theme): Promise<Frame[]> => {
  const frames: Frame[] = []
  for (const [step, actions] of pilotSteps.entries()) {
    for (const frame of actions.keys()) {
      const name = evidenceName(step + 1, frame + 1, theme)
      const receipt = Bun.file(join(directory, name.replace(/\.png$/, ".json")))
      if (!(await receipt.exists())) return frames
      const reading = decodeFrame(await receipt.text())
      if (reading.step !== step + 1 || reading.frame !== frame + 1) throw new Error("The native driver mislabeled a frame.")
      await copyFile(join(directory, name), join(output, name))
      frames.push(reading)
      console.log(name)
    }
  }
  return frames
}

const runTheme = async (
  lab: FixtureLab, theme: Theme, output: string, script: Blob, mode: "case" | "reject"
): Promise<ThemeResult> => withFixtureHome(async (home) => {
  await setup(home, theme, script)
  let outcome: ThemeResult["outcome"] = "passed"
  try {
    await runInLab(lab, home, [process.execPath, "--no-env-file", join(import.meta.dir, "linux-frame.ts"), home, lab.session, theme, mode], true)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    outcome = "launcher-failed"
  }
  const frames = await collect(join(home, "capture"), output, theme)
  if (frames.some(({ checks }) => checks.some(({ passed }) => !passed))) outcome = "assertion-failed"
  if (outcome === "passed" && frames.length !== pilotSteps.flat().length) throw new Error("The native driver omitted a frame.")
  return { theme, frames, outcome }
})

export const playCase = async (id: string, flags: readonly string[]): Promise<void> => {
  if (process.platform !== "linux") throw new Error("Native fixture cases need the private Linux scratch App.")
  if (id !== caseId) throw new Error("No native automation for " + id + ".")
  const { values } = parseArgs({ args: [...flags], options: { output: { type: "string" }, "reject-wrong-assertion": { type: "boolean" } } })
  const output = values.output
  if (output === undefined) throw new Error("Pass --output with the path of a new directory.")
  const lab = await fixtureLab()
  const script = await driver()
  await mkdir(output)
  const readings: ThemeResult[] = []
  for (const theme of themes) {
    const reading = await runTheme(lab, theme, output, script, values["reject-wrong-assertion"] === true ? "reject" : "case")
    readings.push(reading)
    console.log(id + " " + theme + ": " + reading.outcome)
  }
  await Bun.write(join(output, "result.json"), JSON.stringify({ caseId: id, themes: readings }, null, 2) + "\n")
  if (readings.some(({ outcome }) => outcome !== "passed")) process.exitCode = 1
}
