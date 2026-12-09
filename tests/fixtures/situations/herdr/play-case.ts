import { copyFile, cp, mkdir } from "node:fs/promises"
import { isAbsolute, join } from "node:path"
import { parseArgs } from "node:util"
import { withFixtureHome } from "../home"
import { readFixture } from "../read"
import { fixtureDispatch } from "../seed-config"
import { dispatchMachines } from "../settings"
import { savedSession, savedSessionName } from "../chat-session"
import { buildFixtureApp, fixtureLayout } from "./app-build"
import { decodeFrame, decodeUnknownReads, type Frame, type ThemeResult } from "./case-result"
import { captureLanding, themes, type Theme } from "./captures"
import { fixtureLab, runInLab, type FixtureLab } from "./lab"
import { caseRuns, nativeCase } from "./native-cases"
import { caseId, evidenceName } from "./pilot"
import { unknownReadsFile } from "../routes"
import type { Stage } from "../manifest"
import reply from "../replies/thread-late.json" with { type: "json" }

const archiveFetcher = join(import.meta.dir, "../../../../packages/herdr-app/scripts/scratch-app-archives-linux.sh")

const caseArchives = async (home: string): Promise<string> => {
  const supplied = process.env["ORC_SCRATCH_FIXTURE_ARCHIVES"]
  if (supplied !== undefined) {
    if (!isAbsolute(supplied)) throw new Error("Use an absolute path for the scratch App archives.")
    return supplied
  }
  const destination = join(home, "archives")
  const started = performance.now()
  const child = Bun.spawn(["/bin/bash", archiveFetcher, destination], { stdout: "inherit", stderr: "inherit" })
  if (await child.exited !== 0) throw new Error("Could not fetch the pinned scratch App archives.")
  console.log(`Scratch App archives: ${Math.round(performance.now() - started)}ms`)
  return destination
}

const driver = async () => {
  const { success, outputs } = await Bun.build({
    entrypoints: [join(import.meta.dir, "case-driver.ts")],
    format: "esm", target: "bun", minify: true
  })
  const output = outputs.at(0)
  if (!success || output === undefined) throw new Error("Could not build the native case driver.")
  return output
}

const stageLanding = (selected: ReturnType<typeof nativeCase>, stage: Stage) =>
  selected.driver === "visual" ? selected.runs.find(run => run.stage === stage)?.landing ?? "chat" : "chat"

const setup = async (home: string, script: Blob, id: string, stage: Stage) => {
  const selected = nativeCase(id)
  const { situation } = selected
  const landing = stageLanding(selected, stage)
  const settingsFromDisk = selected.driver === "visual" &&
    selected.runs.some(run => run.stage === stage && run.steps.some(step => step.some(({ input }) => input.kind === "refreshSettings")))
  const chat = selected.driver === "visual" ? selected.chat : undefined
  await buildFixtureApp(home, situation, stage, "graphite", await readFixture(home, situation, stage),
    captureLanding(situation, landing), settingsFromDisk, chat !== undefined)
  const appHome = join(home, ".config/herdr-app")
  if (chat !== undefined) await installFakeChat(appHome, chat)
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
    Bun.write(join(appHome, "case-stage"), stage)
  ])
}

const installFakeChat = async (appHome: string, chat: "new" | "saved") => {
  const { outputs } = await Bun.build({ entrypoints: [join(import.meta.dir, "fake-chat.ts")], target: "bun" })
  const program = outputs.at(0)
  if (program === undefined) throw new Error("Could not build the fixture chat.")
  const folder = join(appHome, "chat-home/.orc/chat")
  await mkdir(folder, { recursive: true })
  await Promise.all([
    Bun.write(join(appHome, "fake-chat.js"), program),
    ...(chat === "saved" ? [Bun.write(join(folder, savedSessionName), savedSession)] : [])
  ])
}

type CaseRun = ReturnType<typeof caseRuns>[number]

const collect = async (directory: string, output: string, theme: Theme, { steps, offset }: CaseRun): Promise<Frame[]> => {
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

const keepAppLog = async (home: string, output: string, theme: Theme): Promise<void> => {
  const name = "app-" + theme + ".log"
  const log = join(home, "capture", name)
  if (await Bun.file(log).exists()) await copyFile(log, join(output, name))
}

const reportLauncherFailure = async (
  error: unknown, home: string, output: string, theme: Theme, id: string
): Promise<void> => {
  console.error(error instanceof Error ? error.message : String(error))
  const details = await Bun.file(join(home, "launcher-stderr")).text().catch(() => "")
  if (details.trim() !== "") console.error(details.trimEnd())
  if (await Bun.file(join(home, "fleet-guard-failed")).exists()) throw error
  if (id === "ORC-40") await keepAppLog(home, output, theme)
}

const runStage = async (
  lab: FixtureLab, theme: Theme, output: string, stageHome: string, id: string, mode: "case" | "reject", run: CaseRun, archives: string
): Promise<ThemeResult> => withFixtureHome(async (home): Promise<ThemeResult> => {
  const profile = ".config/herdr-app"
  await cp(join(stageHome, profile), join(home, profile), { recursive: true })
  const selected = nativeCase(id)
  const { situation } = selected
  const layout = fixtureLayout(situation, run.stage, theme, captureLanding(situation, stageLanding(selected, run.stage)),
    selected.driver === "visual" && selected.chat !== undefined)
  await Bun.write(join(home, profile, "layouts/orc.json"), JSON.stringify(layout))
  let outcome: Exclude<ThemeResult["outcome"], "unknown-read"> = "passed"
  try {
    await runInLab(lab, home, [
      process.execPath, "--no-env-file", join(import.meta.dir, "linux-frame.ts"), home, lab.session, theme, mode, archives
    ], true)
  } catch (error) {
    await reportLauncherFailure(error, home, output, theme, id)
    outcome = "launcher-failed"
  }
  const frames = await collect(join(home, "capture"), output, theme, run)
  if (frames.some(({ checks }) => checks.some(({ passed }) => !passed))) outcome = "assertion-failed"
  const recorded = join(home, "capture", unknownReadsFile)
  if (await Bun.file(recorded).exists()) {
    const unknownReads = decodeUnknownReads(await Bun.file(recorded).text())
    await copyFile(recorded, join(output, unknownReadsFile.replace(/\.json$/, "--" + theme + ".json")))
    console.error("The App made reads the fixture does not hold: " + unknownReads.join(", "))
    if (outcome === "passed") return { theme, frames, outcome: "unknown-read", unknownReads }
  }
  if (outcome === "passed" && frames.length !== run.steps.reduce((sum, step) => sum + step.length, 0)) {
    throw new Error("The native driver omitted a frame.")
  }
  const captureMs = frames.reduce((total, frame) => total + frame.durationMs, 0)
  console.log(`Native stage ${id} ${theme} ${run.stage}: capture=${captureMs}ms`)
  return { theme, frames, outcome }
})

const runThemes = async (
  lab: FixtureLab, output: string, script: Blob, id: string, mode: "case" | "reject", archives: string
): Promise<ThemeResult[]> => {
  const readings: ThemeResult[] = themes.map(theme => ({ theme, frames: [], outcome: "passed" }))
  for (const run of caseRuns(nativeCase(id))) {
    const active = readings.filter(({ outcome }) => outcome === "passed")
    if (active.length === 0) break
    const stageResults = await withFixtureHome(async (stageHome) => {
      const started = performance.now()
      await setup(stageHome, script, id, run.stage)
      console.log(`Native stage ${id} ${run.stage}: build=${Math.round(performance.now() - started)}ms`)
      return Promise.allSettled(active.map(({ theme }) => runStage(lab, theme, output, stageHome, id, mode, run, archives)))
    })
    for (const result of stageResults) {
      if (result.status === "rejected") {
        throw result.reason instanceof Error ? result.reason : new Error(String(result.reason))
      }
      const index = readings.findIndex((reading) => reading.theme === result.value.theme)
      readings[index] = { ...result.value, frames: [...readings[index].frames, ...result.value.frames] }
    }
  }
  return readings
}

export const playCase = async (id: string, flags: readonly string[]): Promise<void> => {
  if (process.platform !== "linux") throw new Error("Native fixture cases need the private Linux scratch App.")
  nativeCase(id)
  const { values } = parseArgs({ args: [...flags], options: { output: { type: "string" }, "reject-wrong-assertion": { type: "boolean" } } })
  if (values["reject-wrong-assertion"] && id !== caseId) throw new Error("The negative control is defined only for " + caseId + ".")
  const output = values.output
  if (output === undefined) throw new Error("Pass --output with the path of a new directory.")
  const lab = await fixtureLab()
  const script = await driver()
  await mkdir(output)
  const mode = values["reject-wrong-assertion"] === true ? "reject" : "case"
  const { readings, durationMs } = await withFixtureHome(async (home) => {
    const archives = await caseArchives(home)
    const started = performance.now()
    const themeReadings = await runThemes(lab, output, script, id, mode, archives)
    return { readings: themeReadings, durationMs: Math.round(performance.now() - started) }
  })
  const label = values["reject-wrong-assertion"] === true ? id + " negative control" : id
  for (const { theme, outcome } of readings) console.log(`${label} ${theme}: ${outcome}`)
  console.log(`Native case ${label}: ${durationMs}ms`)
  await Bun.write(join(output, "result.json"), JSON.stringify({ caseId: id, durationMs, themes: readings }, null, 2) + "\n")
  if (readings.some(({ outcome }) => outcome !== "passed")) process.exitCode = 1
}
