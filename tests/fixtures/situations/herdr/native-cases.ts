import type { SituationId, Stage } from "../manifest"
import { readFailure } from "../routes"
import { caseId as pilotId, pilotSteps, stage as pilotStage, situation as pilotSituation } from "./pilot"

export const lineRegions = {
  threadClose: [461, 396, 587, 414],
  inboxClose: [239, 359, 363, 377],
  recommendationLabel: [408, 379, 500, 394],
  inboxSend: [1094, 495, 1182, 514],
  runsRetry: [275, 242, 331, 270],
  configLabel: [214, 141, 363, 169],
  dispatchLabel: [214, 230, 410, 259],
  projectsLabel: [214, 319, 385, 348],
  waitLabel: [214, 407, 441, 436],
  reportBadge: [429, 85, 531, 100],
  waitTaskOneTitle: [214, 217, 400, 240],
  waitTaskOneId: [214, 240, 290, 260],
  waitTaskTwoTitle: [214, 274, 400, 296],
  waitTaskTwoId: [214, 297, 290, 317],
  settingsRefresh: [124, 873, 179, 891],
  firstMachine: [239, 91, 396, 108],
  secondMachine: [239, 154, 397, 172],
  thirdMachine: [239, 217, 410, 235],
  recordedChoice: [483, 350, 590, 369],
  checksLog: [378, 270, 610, 292]
} as const

export const regions = {
  ...lineRegions,
  runs: [5, 120, 359, 420],
  runHeader: [375, 70, 1380, 161],
  thread: [375, 200, 1392, 888],
  inbox: [180, 64, 1220, 888],
  inboxView: [0, 64, 1400, 888],
  settingsSidebar: [4, 65, 185, 150],
  configRow: [214, 168, 950, 191],
  dispatchRow: [214, 257, 950, 282],
  projectsRow: [214, 346, 950, 371],
  waitRow: [214, 435, 950, 461],
  waitGroups: [211, 149, 962, 430]
} as const

type Region = keyof typeof regions
type Target = readonly [region: Region, label: string]
type Check =
  | { readonly kind: "contains" | "omits" | "once" | "clipboard"; readonly target: Target }
  | { readonly kind: "beside"; readonly target: Target; readonly neighbor: Target }
  | { readonly kind: "radio" | "button"; readonly target: Target; readonly active: boolean }

export interface VisualFrame {
  readonly input: { readonly kind: "inspect" } | { readonly kind: "click" | "copy" | "refreshSettings"; readonly target: Target }
    | { readonly kind: "clickPoint"; readonly point: readonly [number, number]; readonly label: string }
  readonly checks: readonly [Check, ...Check[]]
  readonly phase?: number
  readonly withinMs?: number
}

interface VisualCase {
  readonly driver: "visual"
  readonly situation: SituationId
  readonly stage?: Stage
  readonly steps: readonly (readonly VisualFrame[])[]
}

const contains = (region: Region, label: string): Check => ({ kind: "contains", target: [region, label] })
const omits = (region: Region, label: string): Check => ({ kind: "omits", target: [region, label] })
const click = (target: Target, first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "click", target }, checks: [first, ...rest] }]
const once = (region: Region, label: string): Check => ({ kind: "once", target: [region, label] })
const clickPoint = (point: readonly [number, number], label: string, first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "clickPoint", point, label }, checks: [first, ...rest] }]

const agentsTab = [192, 44] as const
const inboxIcon = [1312, 44] as const
const threadTab = [410, 178] as const

const inspect = (first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "inspect" }, checks: [first, ...rest] }]
const inPhase = (phase: number, withinMs: number, [frame]: readonly [VisualFrame]): readonly [VisualFrame] =>
  [{ ...frame, phase, withinMs }]

const cause = "The login expired."
const catalogueRun = "restore the plant"
const springRun = "publish the spring"
const recommend = "Keep the announced date"
const chosen = "Publish early"
const answer = "You chose: " + chosen
const question = "When should the spring catalogue go live?"
const technical = "Technical details"
const send = "Send answer"
const evidence = "The export did not finish."
const queue = "pueue task"
const runsFailed = "Could not read the runs"
const runsRereadFailed = "Could not reread the runs"
const cannotStart = "Could not start orc"
const lockedHome = readFailure.replace(/\.$/, "")
const plantRun = "restore the plant"
const agentsRefreshMs = 4_000
const inboxRefreshMs = 10_000
const refreshSlackMs = 4_000
const retryBeforeRefreshMs = 1_500

const settingsIcon = [1376, 44] as const
const openSettings = clickPoint(settingsIcon, "Settings", contains("settingsSidebar", "Files"))[0]
const fileChecks = [
  { kind: "beside", target: ["configLabel", "settings"], neighbor: ["configLabel", "Read"] },
  { kind: "beside", target: ["dispatchLabel", "Task dispatch rules"], neighbor: ["dispatchLabel", "Read"] },
  { kind: "beside", target: ["projectsLabel", "Project settings"], neighbor: ["projectsLabel", "Read"] },
  { kind: "beside", target: ["waitLabel", "Scheduler wait report"], neighbor: ["waitLabel", "Missing"] },
  contains("configRow", "Sets providers, default models, and review rules."),
  contains("dispatchRow", "Sets which machines, accounts, and models can take tasks."),
  contains("projectsRow", "Lists project checkouts, minimum priorities, and delivery modes."),
  contains("waitRow", "Records why the scheduler left tasks waiting.")
] as const satisfies VisualFrame["checks"]
const selectSettings = (section: "Files" | "Beat status" | "Dispatch", first: Check, ...rest: Check[]) =>
  [openSettings, click(["settingsSidebar", section], first, ...rest)[0]] as const

const dispatchPriority = (priority: 2 | 3): Check => ({
  kind: "beside", target: ["secondMachine", "fixture-build"], neighbor: ["secondMachine", "Priority " + priority]
})

const failed = contains("runs", "Failed 3")
const stoppedRuns = [
  { task: "garden 71", row: "fix roses", id: "fixture-roses", checks: "Rose checks passed" },
  { task: "garden 72", row: "fix tulips", id: "fixture-tulips", checks: "Tulip checks passed" },
  { task: "garden 73", row: "fix lilies", id: "fixture-lilies", checks: "Lily checks passed" }
] as const
const [roses, ...otherStopped] = stoppedRuns
const quota = "No reviewer model has quota left"
const selectStopped = ({ row, id, checks }: typeof stoppedRuns[number]) =>
  click(["runs", row], contains("runHeader", id), contains("checksLog", checks), omits("thread", "Reading the step's output"), omits("thread", "Reading its steps"))

const visualCases = {
  "ORC-23": {
    driver: "visual", situation: "agents-refresh", stage: "after", steps: [
      clickPoint(agentsTab, "Agents", contains("runs", plantRun), omits("runs", runsRereadFailed)),
      inPhase(1, agentsRefreshMs + refreshSlackMs, inspect(contains("runs", runsRereadFailed), contains("runs", plantRun))),
      inPhase(2, retryBeforeRefreshMs, click(["runsRetry", "Retry"], omits("runs", runsRereadFailed), contains("runs", plantRun)))
    ]
  },
  "ORC-44": {
    driver: "visual", situation: "agents-read", stage: "after", steps: [
      clickPoint(agentsTab, "Agents", contains("runs", runsFailed), contains("runs", "exited 1"), omits("runs", plantRun))
    ]
  },
  "ORC-45": {
    driver: "visual", situation: "inbox-read", stage: "after", steps: [
      clickPoint(inboxIcon, "Inbox", contains("inboxView", "orc attention --json exited 1"), contains("inboxView", lockedHome), omits("inboxView", question))
    ]
  },
  "ORC-62": {
    driver: "visual", situation: "agents-read", stage: "before", steps: [
      clickPoint(agentsTab, "Agents", contains("runs", "Reading the runs"), omits("runs", runsFailed), omits("runs", plantRun))
    ]
  },
  "ORC-63": {
    driver: "visual", situation: "agents-missing", stage: "before", steps: [
      clickPoint(agentsTab, "Agents", contains("runs", runsFailed), contains("runs", cannotStart), omits("runs", plantRun))
    ]
  },
  "ORC-64": {
    driver: "visual", situation: "inbox-read", stage: "before", steps: [
      clickPoint(inboxIcon, "Inbox", contains("inboxView", "Reading the inbox"), omits("inboxView", question), omits("inboxView", "exited 1"))
    ]
  },
  "ORC-65": {
    driver: "visual", situation: "inbox-missing", stage: "before", steps: [
      clickPoint(inboxIcon, "Inbox", contains("inboxView", cannotStart), omits("inboxView", question))
    ]
  },
  "ORC-66": {
    driver: "visual", situation: "inbox-refresh", stage: "after", steps: [
      clickPoint(inboxIcon, "Inbox", contains("inbox", question)),
      inPhase(1, inboxRefreshMs + refreshSlackMs, inspect(contains("inboxView", "orc attention --json exited 1"), contains("inboxView", lockedHome))),
      inPhase(2, inboxRefreshMs + refreshSlackMs, inspect(contains("inbox", question), omits("inboxView", "exited 1")))
    ]
  },
  "ORC-11": {
    driver: "visual", situation: "run-died", stage: "before", steps: [
      selectSettings("Files", contains("settingsSidebar", "Beat status"), contains("settingsSidebar", "Dispatch"), ...fileChecks)
    ]
  },
  "ORC-32": {
    driver: "visual", situation: "run-died", stage: "before", steps: [selectSettings("Files", ...fileChecks)]
  },
  "ORC-33": {
    driver: "visual", situation: "settings-waits", stage: "before", steps: [
      selectSettings("Beat status", contains("reportBadge", "No recent report"))
    ]
  },
  "ORC-34": {
    driver: "visual", situation: "settings-waits", steps: [
      selectSettings("Beat status", { kind: "once", target: ["waitGroups", "An account credential was unavailable."] },
        contains("waitTaskOneTitle", "Prune the pear trees"), contains("waitTaskOneId", "garden-1"),
        contains("waitTaskTwoTitle", "Sow the spring peas"), contains("waitTaskTwoId", "garden-2"))
    ]
  },
  "ORC-35": {
    driver: "visual", situation: "settings-dispatch", stage: "before", steps: [
      selectSettings("Dispatch",
        { kind: "beside", target: ["firstMachine", "fixture-relay"], neighbor: ["firstMachine", "Priority 1"] },
        dispatchPriority(2),
        { kind: "beside", target: ["thirdMachine", "fixture-spare"], neighbor: ["thirdMachine", "No priority"] })
    ]
  },
  "ORC-36": {
    driver: "visual", situation: "settings-dispatch", stage: "before", steps: [
      selectSettings("Dispatch", dispatchPriority(2)),
      [{ input: { kind: "refreshSettings", target: ["settingsRefresh", "Refresh"] }, checks: [dispatchPriority(3)] }]
    ]
  },
  "ORC-51": {
    driver: "visual", situation: "run-died", stage: "after", steps: [
      clickPoint(agentsTab, "Agents", once("runs", catalogueRun), contains("runs", "Failed")),
      click(["runs", catalogueRun], contains("runHeader", "fixture-died"), contains("runs", "Failed")),
      clickPoint(threadTab, "Thread", { kind: "once", target: ["thread", "Run failed"] }, contains("thread", cause),
        contains("thread", "Rerun after signing in"), contains("threadClose", "Leave task closed"),
        contains("thread", technical), omits("thread", "orc log"), omits("thread", queue)),
      click(["thread", technical], contains("thread", "orc log fixture-died"), omits("thread", queue)),
      [{ input: { kind: "copy", target: ["thread", cause] }, checks: [{ kind: "clipboard", target: ["thread", cause] }] }]
    ]
  },
  "ORC-52": {
    driver: "visual", situation: "run-died-unknown", stage: "after", steps: [
      clickPoint(inboxIcon, "Inbox", contains("inbox", "Run failed")),
      inspect(contains("inbox", "Cause unknown"), contains("inbox", "Rerun"), contains("inboxClose", "Leave task closed"),
        omits("inbox", evidence)),
      click(["inbox", technical], contains("inbox", evidence), contains("inbox", "fixture-unknown"), omits("inbox", queue))
    ]
  },
  "ORC-53": {
    driver: "visual", situation: "decider-escalated", stage: "after", steps: [
      clickPoint(inboxIcon, "Inbox", contains("inbox", question)),
      inspect(contains("inbox", "Both options leave the same prices in place"),
        { kind: "beside", target: ["inbox", recommend], neighbor: ["recommendationLabel", "Recommended"] },
        { kind: "radio", target: ["inbox", recommend], active: false },
        { kind: "button", target: ["inboxSend", send], active: false }),
      click(["inbox", recommend], { kind: "radio", target: ["inbox", recommend], active: true },
        { kind: "button", target: ["inboxSend", send], active: true }, omits("inbox", "Answer recorded"))
    ]
  },
  "ORC-54": {
    driver: "visual", situation: "thread-answered", stage: "after", steps: [
      clickPoint(agentsTab, "Agents", contains("runs", springRun)),
      click(["runs", springRun], contains("runHeader", "fixture-answered")),
      clickPoint(threadTab, "Thread", contains("thread", answer), omits("thread", question), omits("thread", send)),
      clickPoint([433, 236], "Recorded choice", contains("thread", question),
        { kind: "radio", target: ["recordedChoice", chosen], active: true })
    ]
  },
  "ORC-60": {
    driver: "visual", situation: "reviewer-wait", stage: "after", steps: [
      clickPoint(agentsTab, "Agents", failed, omits("runs", "event"), ...stoppedRuns.map(({ task }) => once("runs", task))),
      [...click(["runs", roses.row], contains("runHeader", roses.id)),
        ...clickPoint(threadTab, "Thread", once("thread", "Run failed"), contains("thread", quota))],
      clickPoint(inboxIcon, "Inbox", contains("inbox", "Run failed"), contains("inbox", quota))
    ]
  },
  "ORC-61": {
    driver: "visual", situation: "reviewer-wait", stage: "after", steps: [
      clickPoint(agentsTab, "Agents", failed, ...stoppedRuns.map(({ row }) => contains("runs", row))),
      [...click(["runs", "Failed 3"], omits("runs", roses.row), ...otherStopped.map(({ row }) => omits("runs", row))),
        ...click(["runs", "Failed 3"], failed, ...stoppedRuns.map(({ row }) => contains("runs", row)))],
      ...stoppedRuns.map(selectStopped)
    ]
  }
} as const satisfies Readonly<Record<string, VisualCase>>

const pilot = { driver: "pilot", situation: pilotSituation, stage: pilotStage, steps: pilotSteps } as const
const registry: ReadonlyMap<string, typeof pilot | VisualCase> = new Map<string, typeof pilot | VisualCase>([
  [pilotId, pilot], ...Object.entries(visualCases)
])
export const nativeCaseIds = [...registry.keys()]
export const nativeCase = (id: string): typeof pilot | VisualCase => {
  const found = registry.get(id)
  if (found === undefined) throw new Error("No native automation for " + id + ".")
  return found
}
