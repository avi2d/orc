import { chmod, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { SubscriptionReport } from "@avi2dg/orc-schema"
import machineSample from "../herdr-resources/machine-overview.json" with { type: "json" }
import { fixtureEnv } from "./home"
import type { ResourceCase, SituationId } from "./manifest"
import { resourceReports, type SavedReply } from "./routes"

const [quotaReport, machineReport] = resourceReports

type LoadedCase = Extract<ResourceCase, { readonly quota: string }>

const subquoSnapshot = (quota: LoadedCase["quota"], clock: string) => {
  const at = Date.parse(clock)
  const fresh = (id: string, percentLeft: number, minutes: number) => ({
    status: "fresh", source: "provider", observedAt: clock, validUntil: new Date(at + 120_000).toISOString(),
    windows: [{ id, scope: "all", percentLeft, resetsAt: new Date(at + minutes * 60_000).toISOString() }]
  })
  const claude = { id: "main", provider: "claude" }
  const accounts = quota === "empty" ? [] : quota === "unreadable" ? [
    { ...claude, observation: { status: "unavailable", code: "auth_required" } },
    { id: "codex", provider: "codex", observation: { ...fresh("five-hour", 60, 190),
      windows: [{ id: "five-hour", status: "not_returned", percentLeft: null, resetsAt: null }] } }
  ] : [
    { ...claude, observation: fresh("five-hour", { normal: 80, "near-limit": 5, exhausted: 0 }[quota], 190) },
    { id: "opencode-go", provider: "opencode-go", observation: fresh("monthly", 60, 4_320) }
  ]
  return { version: "subquo.v1", writtenAt: clock, accounts }
}

const clockPreload = join(import.meta.dir, "read-clock.ts")
const dash = join(import.meta.dir, "../../../packages/cli/src/bin.ts")

const installCommand = async (home: string, name: "subquo" | "ssh", script: string): Promise<void> => {
  const path = join(home, "bin", name)
  await writeFile(path, "#!/bin/sh\n" + script)
  await chmod(path, 0o700)
}

const mockPeer = (state: LoadedCase, clock: string): string | undefined => {
  if (state.machines === "offline") return "printf '%s\\n' 'machine is offline' >&2\nexit 1\n"
  if (state.quota !== "unreadable" && state.peerAgeMinutes === undefined) return undefined
  const read = {
    schemaVersion: 1, readAt: Date.parse(clock) - (state.peerAgeMinutes ?? 0) * 60_000,
    accounts: state.peerAgeMinutes === undefined
      ? [{ provider: "opencode-go", title: "opencode-go", keys: ["default"], windows: { kind: "ok", value: [] } }]
      : [{ provider: "codex", title: "peer-codex", keys: ["build-box-only"], windows: { kind: "ok", value: [{
        id: "peer-hour", label: "peer-hour", reset: Date.parse(clock) + 60 * 60_000,
        usedPoints: 35, leftPoints: 65, start: null, elapsedFraction: null
      }] } }]
  } satisfies typeof SubscriptionReport.Type
  return `printf '%s\\n' '${JSON.stringify(read)}'\n`
}

const readSubscriptions = async (home: string, id: SituationId, clock: string, state: LoadedCase): Promise<SavedReply> => {
  await installCommand(home, "subquo",
    'if [ "$#" -ne 2 ] || [ "$1" != read ] || [ "$2" != --json ]; then exit 126; fi\n' +
    `printf '%s\\n' '${JSON.stringify(subquoSnapshot(state.quota, clock))}'\n`)
  const peer = mockPeer(state, clock)
  if (peer !== undefined) {
    await installCommand(home, "ssh",
      'if [ "$#" -ne 2 ] || [ "$1" != build-box ]; then exit 126; fi\n' +
      peer)
  }
  const args = ["report", quotaReport]
  const child = Bun.spawn([process.execPath, "--no-env-file", "--preload", clockPreload, dash, ...args], {
    cwd: home,
    env: {
      ...fixtureEnv(home), ORC_FIXTURE_SITUATION: id,
      ...(peer === undefined ? {} : { ORC_DASH_REMOTE_MACHINE: "build-box", ORC_DASH_REMOTE_SESSION_QUOTA: "ssh build-box 'orc-dash report session-quota'" })
    },
    stdin: "ignore", stdout: "pipe", stderr: "pipe"
  })
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  if (code !== 0) throw new Error(`Fixture read failed: orc-dash ${args.join(" ")}\n${stderr.trim()}`)
  return { command: "orc-dash", args, reply: { code, stdout, stderr } }
}

const documentReply = (report: typeof resourceReports[number], generatedAt: string, sources: object): SavedReply => ({
  command: "orc-dash", args: ["report", report],
  reply: { code: 0, stderr: "", stdout: JSON.stringify({ schemaVersion: 1, generatedAt, sources }) }
})

const offline = { kind: "unreachable", reason: "machine is offline" }
const unread = (reason: string) => ({ kind: "unreachable", reason })

const machineReply = (clock: string, state: LoadedCase["machines"]): SavedReply => {
  const { resources, queues } = machineSample.sources
  if (state === "online") return documentReply(machineReport, clock, machineSample.sources)
  if (state === "empty") return documentReply(machineReport, clock, {
    resources: { ...resources, machines: [] }, queues: { ...queues, machines: [] }
  })
  return documentReply(machineReport, clock, {
    resources: { ...resources, machines: resources.machines.map(({ name, reading }) => ({
      name, reading: name === "build-box" ? offline : {
        ...reading, value: { machine: {
          ...reading.value.machine,
          load: { kind: "ok", value: [12.5, 11, 9] },
          disk: unread("disk usage was not returned")
        } }
      }
    })) },
    queues: { ...queues, machines: queues.machines.map(({ name, runs }) => ({ name, runs: name === "build-box" ? offline : runs })) }
  })
}

const commandFailure = (report: typeof resourceReports[number]): SavedReply => ({
  command: "orc-dash", args: ["report", report],
  reply: { code: 1, stdout: "", stderr: "The report command could not finish." }
})

export type ResourceReplies = { readonly cached: ReadonlyArray<SavedReply> } & (
  | { readonly kind: "pending" }
  | { readonly kind: "answered"; readonly served: ReadonlyArray<SavedReply> }
)

export const readResourceReports = async (home: string, id: SituationId, clock: string, state: ResourceCase): Promise<ResourceReplies> => {
  const loaded = async (sample: LoadedCase) => [await readSubscriptions(home, id, clock, sample), machineReply(clock, sample.machines)]
  if ("quota" in state) return { kind: "answered", served: await loaded(state), cached: [] }
  const cached = "cached" in state && state.cached ? await loaded({ quota: "normal", machines: "online" }) : []
  const { reports } = state
  if (reports === "pending") return { kind: "pending", cached }
  if (reports === "command-failed") return { kind: "answered", served: resourceReports.map(commandFailure), cached }
  if (reports === "invalid") return { kind: "answered", served: resourceReports.map((report) => documentReply(report, clock, {})), cached }
  const failed = (error: string) => ({ status: "failed", error })
  return { kind: "answered", cached, served: [
    documentReply(quotaReport, clock, { quota: failed("No subscription source answered.") }),
    documentReply(machineReport, clock, { resources: failed("No machine source answered."), queues: { status: "ok", machines: [] } })
  ] }
}
