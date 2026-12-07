import { type ReadPlan, type Reply, type Route, resourceReports } from "./routes"

export const stages = ["before", "after"] as const
export type Stage = typeof stages[number]

type ExpectedState =
  | { readonly openQuestions: number }
  | { readonly agentDecisions: number }
  | { readonly board: ReadonlyArray<readonly [task: string, project: string, lane: "Planned" | "Running" | "Done"]> }
  | { readonly runStatus: "running" | "failed"; readonly deathReported: boolean }
  | { readonly reviewerWaits: number; readonly attentionEvents: number }
  | { readonly threadEntries: ReadonlyArray<"question" | "answer"> }
  | { readonly waitsOn: string | null }
  | { readonly runCount: number }
  | { readonly updateFailure: string | null }
  | { readonly questionOwner: "decider" | "user"; readonly recommendation: string | null }

interface Situation {
  readonly title: string
  readonly clock: string
  readonly focus: Stage
  readonly expected: Readonly<Record<Stage, ExpectedState>>
}

const clock = "2026-01-15T12:00:00.000Z"
const updateFailure = "The installer refused the release because its checksum did not match."

const taskSituations = {
  "agents-changes": {
    title: "Seven changed files in three folders", clock, focus: "after", task: "garden-70", run: "fixture-changes",
    expected: { before: { runCount: 1 }, after: { runCount: 1 } }
  },
  "agents-inventory": {
    title: "Garden work, an orchard run and a meadow run", clock, focus: "after",
    expected: { before: { runCount: 2 }, after: { runCount: 5 } }
  },
  "inbox-questions": {
    title: "Open questions about garden pots", clock, focus: "after",
    expected: { before: { openQuestions: 2 }, after: { openQuestions: 10 } }
  },
  "inbox-decision": {
    title: "An agent chose a place for the pots", clock, focus: "after",
    expected: { before: { agentDecisions: 1 }, after: { agentDecisions: 1 } }
  },
  "board-inventory": {
    title: "The backlog board inventory", clock, focus: "after",
    expected: {
      before: { board: [] },
      after: { board: [["garden-11", "garden", "Planned"], ["garden-12", "garden", "Running"], ["archive-1", "archive", "Done"]] }
    }
  },
  "run-died": {
    title: "A run died", clock, focus: "after", task: "garden-1", run: "fixture-died",
    expected: { before: { runStatus: "running", deathReported: false }, after: { runStatus: "failed", deathReported: true } }
  },
  "run-died-unknown": {
    title: "A run failed without a cause", clock, focus: "after", task: "garden-6", run: "fixture-unknown",
    expected: { before: { runStatus: "running", deathReported: false }, after: { runStatus: "failed", deathReported: true } }
  },
  "reviewer-wait": {
    title: "Three runs stopped when no reviewer had quota", clock, focus: "after",
    expected: { before: { reviewerWaits: 0, attentionEvents: 0 }, after: { reviewerWaits: 3, attentionEvents: 3 } }
  },
  "thread-answered": {
    title: "An answer was recorded while a run was active", clock, focus: "after", task: "garden-5", run: "fixture-answered",
    expected: { before: { threadEntries: ["question"] }, after: { threadEntries: ["question", "answer"] } }
  },
  "thread-late": {
    title: "An answer was recorded after a run stopped", clock, focus: "after", task: "garden-2", run: "fixture-late",
    expected: { before: { threadEntries: ["question"] }, after: { threadEntries: ["question", "answer"] } }
  },
  "task-held": {
    title: "A task waits on another task", clock, focus: "before", task: "garden-3", prerequisite: "garden-4",
    expected: { before: { waitsOn: "garden-4" }, after: { waitsOn: null } }
  },
  "update-failed": {
    title: "A machine update failed", clock, focus: "before",
    expected: { before: { updateFailure }, after: { updateFailure: null } }
  },
  "decider-escalated": {
    title: "The decider passed a question to the owner", clock, focus: "after", task: "garden-5", run: "fixture-escalated",
    expected: {
      before: { questionOwner: "decider", recommendation: null },
      after: { questionOwner: "user", recommendation: "Keep the announced date" }
    }
  }
} as const satisfies Readonly<Record<string, Situation & Partial<Record<"task" | "run" | "prerequisite", string>>>>

type Quota = "normal" | "near-limit" | "exhausted" | "unreadable" | "empty"
type Machines = "online" | "offline" | "empty"

export type ResourceCase =
  | { readonly quota: Quota; readonly machines: Machines; readonly peerAgeMinutes?: number }
  | { readonly reports: "pending" | "command-failed"; readonly cached: boolean }
  | { readonly reports: "source-failed" | "invalid" }

const resourceChoice = (title: string, before: ResourceCase, after: ResourceCase) => ({
  title, clock, focus: "before" as const, resources: { before, after }
})

export const resourceCases = {
  "resources-quota": resourceChoice("Quota below pace and near the limit",
    { quota: "normal", machines: "online" }, { quota: "near-limit", machines: "online" }),
  "resources-account": resourceChoice("An exhausted quota and unreadable accounts",
    { quota: "exhausted", machines: "online" }, { quota: "unreadable", machines: "online" }),
  "resources-machines": resourceChoice("An offline machine and an empty inventory",
    { quota: "normal", machines: "offline" }, { quota: "empty", machines: "empty" }),
  "resources-read": resourceChoice("A pending and a failed first read",
    { reports: "pending", cached: false }, { reports: "command-failed", cached: false }),
  "resources-refresh": resourceChoice("A pending and a failed refresh of saved readings",
    { reports: "pending", cached: true }, { reports: "command-failed", cached: true }),
  "resources-report": resourceChoice("Reports with source failures or invalid documents",
    { reports: "source-failed" }, { reports: "invalid" }),
  "resources-peer": resourceChoice("A remote quota reading crosses the freshness limit",
    { quota: "normal", machines: "online", peerAgeMinutes: 5 }, { quota: "normal", machines: "online", peerAgeMinutes: 6 })
}

const readRoutes = {
  backlog: [{ command: "orc", args: ["backlog", "--json"] }],
  agents: [{ command: "orc", args: ["runs", "--json", "--local"] }],
  inbox: [{ command: "orc", args: ["attention", "--json"] }],
  settings: [{ command: "orc", args: ["app", "settings", "--json"] }],
  resources: resourceReports.map((report) => ({ command: "orc-dash", args: ["report", report] }))
} as const satisfies Readonly<Record<string, ReadonlyArray<Route>>>

type ReadArea = keyof typeof readRoutes
type Phases = ReadPlan["phases"]

const seedOf = {
  backlog: { situation: "task-held", stage: "before" },
  agents: { situation: "run-died", stage: "before" },
  inbox: { situation: "decider-escalated", stage: "after" },
  settings: null,
  resources: null
} as const satisfies Readonly<Record<ReadArea, { readonly situation: TaskSituationId; readonly stage: Stage } | null>>

const readChoice = (area: ReadArea, title: string, focus: Stage, before: Phases, after: Phases) => {
  const plans = (phases: Phases) => readRoutes[area].map((route) => ({ route, phases }))
  return { title, clock, focus, seed: seedOf[area], reads: { before: plans(before), after: plans(after) } }
}

const firstRead = (area: ReadArea, name: string) =>
  readChoice(area, `The first ${name} read is pending, then fails`, "after", ["pending"], ["failed"])
const reread = (area: ReadArea, name: string) =>
  readChoice(area, `A ${name} reread is pending, then fails after a good read`, "after", ["saved", "pending"], ["saved", "failed", "saved"])
const missing = (area: ReadArea, name: string) =>
  readChoice(area, `The ${name} command cannot start, then can`, "before", ["unavailable"], ["saved"])

const emptyBacklog = {
  code: 0,
  stdout: JSON.stringify({ schema: "orc.backlog.v1", tasks: [], events: [], merged: [], projects: [{ name: "garden" }], room: null }),
  stderr: ""
} satisfies Reply

const readCases = {
  "backlog-task-removed": readChoice("backlog", "The selected task disappears from the backlog", "after", ["saved"], ["saved", emptyBacklog]),
  "backlog-read": firstRead("backlog", "backlog"),
  "backlog-refresh": reread("backlog", "backlog"),
  "backlog-missing": missing("backlog", "backlog"),
  "agents-read": firstRead("agents", "run list"),
  "agents-refresh": reread("agents", "run list"),
  "agents-missing": missing("agents", "run list"),
  "inbox-read": firstRead("inbox", "inbox"),
  "inbox-refresh": reread("inbox", "inbox"),
  "inbox-missing": missing("inbox", "inbox"),
  "settings-read": firstRead("settings", "settings"),
  "settings-refresh": reread("settings", "settings"),
  "settings-missing": missing("settings", "settings"),
  "resources-missing": missing("resources", "resource report")
}

const settingsCases = {
  "settings-waits": { title: "Scheduler waits", clock, focus: "before" },
  "settings-dispatch": { title: "Machine priorities", clock, focus: "before" }
} as const

const agentsCases = {
  "agents-empty": {
    title: "No runs or tasks", clock, focus: "after",
    expected: { before: { runCount: 0 }, after: { runCount: 0 } }
  }
} as const

export const situations = { ...taskSituations, ...resourceCases, ...readCases, ...settingsCases, ...agentsCases }
type TaskSituationId = keyof typeof taskSituations
export const isTaskSituationId = (value: SituationId): value is TaskSituationId => Object.hasOwn(taskSituations, value)
export type SituationId = keyof typeof situations
export const isSituationId = (value: string): value is SituationId => Object.hasOwn(situations, value)

export const fixtureTime = (id: SituationId, minutes: number): string =>
  new Date(Date.parse(situations[id].clock) + minutes * 60_000).toISOString()
