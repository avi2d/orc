import { cp, readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { buildMods } from "../../../../packages/herdr-app/scripts/build-mods"
import layout from "../../../../packages/herdr-app/layouts/orc.json" with { type: "json" }
import { reportFile } from "../agents-inventory"
import { fixtureEnv } from "../home"
import { situations, type SituationId, type Stage } from "../manifest"
import { readResourceReports } from "../resource-reports"
import { phaseFile, type ReadPlan, resourceReports, type SavedReply, uninstalledPlans, unknownReadsFile } from "../routes"
import { landings, type Landing, type Theme } from "./captures"

interface FixtureResourceRead {
  readonly clock: number
  readonly pending: boolean
}

export const fixtureAdapter = (
  reads: ReadonlyArray<SavedReply>, resources?: FixtureResourceRead, plans: ReadonlyArray<ReadPlan> = [], settingsFromDisk = false,
  seenDecisions = false, files: Readonly<Record<string, string>> = {}
): Bun.BunPlugin => ({
  name: "read-only fixture",
  setup(build) {
    const host = "fixture-host"
    const reportKeys = resources === undefined ? [] : resourceReports.map((report) => JSON.stringify(["orc-dash", "report", report]))
    if (resources !== undefined) {
      build.onLoad({ filter: /[/](mods[/]orc-resources[/]main|src[/]settings-view)\.ts$/ }, async ({ path }) => ({
        contents: `const Date = class extends globalThis.Date { static now() { return ${resources.clock} } }\n` + await readFile(path, "utf8"),
        loader: "ts", resolveDir: dirname(path)
      }))
    }
    build.onResolve({ filter: /^herdr$/ }, () => ({ path: "fixture-herdr", namespace: "fixture" }))
    build.onResolve({ filter: /^fixture-host$/ }, () => ({ path: "herdr", external: true }))
    build.onLoad({ filter: /^fixture-herdr$/, namespace: "fixture" }, () => ({
      contents: `
        import { appHome, exec as hostExec, readTextFile as hostRead, setShared, writeTextFile as hostWrite } from "${host}"
        import { plannedAnswer, savedReply } from ${JSON.stringify(join(import.meta.dir, "../routes.ts"))}
        export { appHome, closeOverlay, home, layout, nextCommand, notify, openOverlay, props, run, setShared, settings, shared, theme, themes, window } from "${host}"
        const reads = ${JSON.stringify(reads)}
        const reportKeys = new Set(${JSON.stringify(reportKeys)})
        const plans = ${JSON.stringify(plans)}
        const unknown = new Set()
        let written = null
        let recording = Promise.resolve()
        const refuse = (route, command, args) => {
          unknown.add(route)
          const home = appHome()
          if (home !== undefined) {
            const text = JSON.stringify([...unknown])
            recording = recording.then(() => hostWrite(home + "/${unknownReadsFile}", text, written)).then(() => { written = text })
          }
          return recording.then(() => savedReply([], command, args))
        }
        const phase = async () => plans.length === 0 ? 0 : Number(await hostRead(appHome() + "/${phaseFile}").catch(() => null) ?? 0) || 0
        export async function exec(command, args = [], options) {
          const route = JSON.stringify([command, ...args])
          if (options?.on != null || options?.cwd !== undefined) return refuse(route, command, args)
          setShared("fixture.read." + route, true)
          if (${resources?.pending === true} && reportKeys.has(route)) return new Promise(() => {})
          if (${settingsFromDisk} && route === '["orc","app","settings","--json"]') {
            const profile = appHome()
            return hostExec("/lab/bin/bun", ["--no-env-file", profile + "/settings-reader.js", profile + "/settings-home"])
          }
          const answer = plannedAnswer(reads, plans, await phase(), command, args)
          switch (answer.kind) {
            case "reply": return answer.reply
            case "pending": return new Promise(() => {})
            case "unavailable": throw new Error("Read-only fixture: " + command + " cannot start.")
            case "unknown": return refuse(route, command, args)
          }
        }
        const files = new Map(Object.entries(${JSON.stringify(files)}))
        const isSeenDecisions = path => ${seenDecisions} && path === appHome() + "/orc-seen-decisions.json"
        export async function readTextFile(path) { return files.get(path) ?? (isSeenDecisions(path) ? hostRead(path) : null) }
        export async function writeTextFile(path, text, previous) {
          if (!isSeenDecisions(path)) throw new Error("Read-only fixture: write refused.")
          return hostWrite(path, text, previous)
        }
        export async function hc() { return { code: 126, stdout: "", stderr: "Read-only fixture: core command refused." } }
      `,
      loader: "ts",
      resolveDir: import.meta.dir
    }))
  }
})

const assembleFixtureLayout = (id: SituationId, stage: Stage, theme: Theme, landing: Landing) => {
  const children = layout.children.map((child) => {
    if (child.id === "orc-chat") return { id: child.id, type: "block", content: { mod: "orc-chat", props: { view: "unavailable" } } }
    if (child.id === "orc-board" && landing.view === "orc-board" && landing.task !== undefined) {
      return { ...child, children: child.children?.map((pane) => pane.id === "orc-task"
        ? { ...pane, content: { ...pane.content, props: { initialThreadTask: landing.task } } }
        : pane) }
    }
    if (child.id !== "orc-agents") return child
    const snapshotTime = Date.parse(situations[id].clock)
    const run = landing.view === "orc-agents" ? landing.run : undefined
    const props = run === undefined ? { snapshotTime } : { snapshotTime, initialThreadRun: run }
    return { ...child, children: child.children?.map((pane) => pane.id === "orc-agents-runs"
      ? { ...pane, content: { ...pane.content, props } }
      : pane) }
  })
  return {
    id: "orc-fixture", type: "column",
    children: [
      { id: "orc-fixture-label", type: "block", size: { px: 24 }, content: { mod: "orc-fixture-label", props: { id, stage, theme, view: landing.view, ...("task" in landing ? { task: landing.task } : {}), ...("run" in landing ? { run: landing.run } : {}) } } },
      { id: layout.id, type: layout.type, header: layout.header, children, active: landing.view }
    ] as const
  }
}

export const fixtureLayout: typeof assembleFixtureLayout = assembleFixtureLayout

const installMarker = async (appHome: string): Promise<void> => {
  const mod = appHome + "/mods/orc-fixture-label"
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "marker.ts")],
    outdir: mod, naming: "main.js", format: "esm", target: "browser", external: ["herdr", "gpui-kit", "gpui-base"]
  })
  if (!result.success) throw new Error("Could not build the fixture label.")
  await Bun.write(mod + "/mod.json", JSON.stringify({ place: "none", title: "Read-only fixture" }))
}

export const buildFixtureApp = async (
  home: string, id: SituationId, stage: Stage, theme: Theme, reads: ReadonlyArray<SavedReply>,
  landing: Landing = landings[id], settingsFromDisk = false
): Promise<void> => {
  const appHome = join(home, ".config/herdr-app")
  const bundle = join(home, "bundle")
  const situation = situations[id]
  const resourceCase = "resources" in situation ? situation.resources[stage] : { quota: "normal", machines: "online" } as const
  const reports = await readResourceReports(home, id, situation.clock, resourceCase)
  const saved = reports.kind === "answered" ? [...reads, ...reports.served] : reads
  const resourceRead = { clock: Date.parse(situation.clock), pending: reports.kind === "pending" }
  const cached = Object.fromEntries(reports.cached.map(({ args, reply }) => {
    const document: unknown = JSON.parse(reply.stdout)
    return ["orc.resources." + args[1], document]
  }))
  const fixtureReport = reportFile(fixtureEnv(home)["ORC_HOME"] ?? "")
  const files = id === "agents-inventory" ? { [fixtureReport]: await readFile(fixtureReport, "utf8") } : {}
  const plans = "reads" in situation ? situation.reads[stage] : []
  const uninstalled = uninstalledPlans(saved, plans)
  if (uninstalled.length > 0) throw new Error("The fixture plans reads it never installed: " + uninstalled.join(", "))
  await buildMods(bundle, { plugins: [fixtureAdapter(saved, resourceRead, plans, settingsFromDisk, id === "inbox-decision", files)] })
  await cp(bundle, appHome, { recursive: true })
  await Promise.all([
    installMarker(appHome),
    Bun.write(appHome + "/layouts/orc.json", JSON.stringify(fixtureLayout(id, stage, theme, landing))),
    Bun.write(appHome + "/shared.json", JSON.stringify({
      ...cached,
      "frame.welcomed": "finished",
      ...(landing.view === "orc-board" && landing.task !== undefined ? { "orc.board.selected": landing.task } : {})
    })),
    Bun.write(appHome + "/settings.json", JSON.stringify({ theme: theme === "paper" ? "Paper" : "Graphite" })),
    Bun.write(appHome + "/window.json", JSON.stringify({ state: "windowed", bounds: [100, 80, 1400, 900] }))
  ])
}
