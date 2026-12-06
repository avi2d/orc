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
  seenDecisions = false, files: Readonly<Record<string, string>> = {}, chat = false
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
        import { appHome, exec as hostExec, hc as hostHc, home as hostHome, layout as hostLayout, readTextFile as hostRead, run as hostRun, setShared, writeTextFile as hostWrite } from "${host}"
        import { plannedAnswer, savedReply } from ${JSON.stringify(join(import.meta.dir, "../routes.ts"))}
        export { appHome, closeOverlay, nextCommand, notify, openOverlay, props, setShared, settings, shared, theme, themes, window } from "${host}"
        const chat = ${chat}
        // The App reads the views stack as the layout root; the fixture label column wraps it.
        export function layout() {
          const root = hostLayout()
          return chat ? root.children.find((child) => child.id === "${layout.id}") : root
        }
        export function run(name, args) {
          if (!chat || name !== "layout.set") return hostRun(name, args)
          const root = hostLayout()
          return hostRun(name, { layout: { ...root, children: root.children.map((child) => child.id === args.layout.id ? args.layout : child) } })
        }
        export function home() { return chat ? appHome() + "/chat-home" : hostHome() }
        const chatFolder = () => home() + "/.orc/chat"
        const chatFile = (path) => chat && typeof path === "string" && path.startsWith(chatFolder() + "/") &&
          /^drawer-[0-9]+[.]jsonl(?:[.][0-9]+[.][0-9]+[.]open)?$/.test(path.slice(chatFolder().length + 1))
        const chatExec = (command, args) => args.length === 2 && (
          command === "mkdir" && args[0] === "-p" && args[1] === chatFolder() ||
          command === "ls" && args[0] === "-1" && args[1] === chatFolder() ||
          command === "sh" && args[0] === "-c" && args[1] === "echo $PPID" ||
          command === "rm" && args[0] === "-f" && chatFile(args[1]) && args[1].endsWith(".open")
        )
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
          if (chat && options === undefined && chatExec(command, args)) return hostExec(command, args)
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
            case "unavailable": throw new Error("\`herdr.exec\`: cannot run " + command + ": No such file or directory (os error 2)")
            case "unknown": return refuse(route, command, args)
          }
        }
        const files = new Map(Object.entries(${JSON.stringify(files)}))
        const isSeenDecisions = path => ${seenDecisions} && path === appHome() + "/orc-seen-decisions.json"
        const writable = path => isSeenDecisions(path) || chatFile(path)
        export async function readTextFile(path) { return files.get(path) ?? (writable(path) ? hostRead(path) : null) }
        export async function writeTextFile(path, text, previous) {
          if (!writable(path)) throw new Error("Read-only fixture: write refused.")
          return hostWrite(path, text, previous)
        }
        export async function hc(args) {
          if (!chat) return { code: 126, stdout: "", stderr: "Read-only fixture: core command refused." }
          if (args.length === 3 && ["get", "kill", "rm"].includes(args[0]) && args[1] && args[2] === "--json") return hostHc(args)
          const session = args[14]
          const lease = args[10]?.slice("ORC_CHAT_DRAWER_LEASE=".length)
          const launch = ["run", "--bg", "--json", "--no-parent", "--name", "orc-chat-pane", "--cwd", home(), "--", "env",
            "ORC_CHAT_DRAWER_LEASE=" + lease, "orc", "chat", "--session", session]
          if (chatFile(session) && !session.endsWith(".open") && chatFile(lease) && lease.startsWith(session + ".") &&
            lease.endsWith(".open") && JSON.stringify(args) === JSON.stringify(launch)) {
            return hostHc([...args.slice(0, 11), "/lab/bin/bun", "--no-env-file", appHome() + "/fake-chat.js", ...args.slice(12)])
          }
          return refuse(JSON.stringify(["hc", ...args]), "hc", args)
        }
      `,
      loader: "ts",
      resolveDir: import.meta.dir
    }))
  }
})

const assembleFixtureLayout = (id: SituationId, stage: Stage, theme: Theme, landing: Landing, chat = false) => {
  const children = layout.children.map((child) => {
    if (child.id === "orc-chat" && !chat) return { id: child.id, type: "block", content: { mod: "orc-chat", props: { view: "unavailable" } } }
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
  landing: Landing = landings[id], settingsFromDisk = false, chat = false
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
  await buildMods(bundle, { plugins: [fixtureAdapter(saved, resourceRead, plans, settingsFromDisk, id === "inbox-decision", files, chat)] })
  await cp(bundle, appHome, { recursive: true })
  await Promise.all([
    installMarker(appHome),
    Bun.write(appHome + "/layouts/orc.json", JSON.stringify(fixtureLayout(id, stage, theme, landing, chat))),
    Bun.write(appHome + "/shared.json", JSON.stringify({
      ...cached,
      "frame.welcomed": "finished",
      ...(landing.view === "orc-board" && landing.task !== undefined ? { "orc.board.selected": landing.task } : {})
    })),
    Bun.write(appHome + "/settings.json", JSON.stringify({ theme: theme === "paper" ? "Paper" : "Graphite" })),
    Bun.write(appHome + "/window.json", JSON.stringify({ state: "windowed", bounds: [100, 80, 1400, 900] }))
  ])
}
