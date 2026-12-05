import type { SituationId, Stage } from "../manifest"
import { caseId as pilotId, pilotSteps, situation as pilotSituation, stage as pilotStage } from "./pilot"

export const lineRegions = {
  threadClose: [461, 396, 587, 414],
  inboxClose: [239, 359, 363, 377],
  recommendationLabel: [408, 379, 500, 394],
  inboxSend: [1094, 495, 1182, 514],
  recordedChoice: [483, 350, 590, 369],
  checksLog: [378, 270, 610, 292],
  firstRunGroup: [9, 122, 119, 143],
  projectSelection: [179, 76, 278, 103],
  gardenChoice: [115, 145, 169, 161],
  allRunsChoice: [114, 200, 182, 219],
  reportTab: [528, 169, 583, 187]
} as const

export const regions = {
  ...lineRegions,
  runs: [5, 120, 359, 420],
  runList: [5, 115, 359, 900],
  report: [374, 205, 1050, 340],
  emptyRows: [5, 225, 359, 900],
  runHeader: [375, 70, 1380, 161],
  thread: [375, 200, 1392, 888],
  inbox: [180, 64, 1220, 888]
} as const

type Region = keyof typeof regions
type Target = readonly [region: Region, label: string]
type Check =
  | { readonly kind: "contains" | "omits" | "once" | "clipboard"; readonly target: Target }
  | { readonly kind: "beside" | "larger"; readonly target: Target; readonly neighbor: Target }
  | { readonly kind: "blank"; readonly region: Region; readonly element: string }
  | { readonly kind: "radio" | "button"; readonly target: Target; readonly active: boolean }

export interface VisualFrame {
  readonly input: { readonly kind: "inspect" } | { readonly kind: "click" | "copy"; readonly target: Target }
    | { readonly kind: "clickPoint"; readonly point: readonly [number, number]; readonly label: string }
    | { readonly kind: "type"; readonly point: readonly [number, number]; readonly label: string; readonly text: string }
    | { readonly kind: "clear"; readonly point: readonly [number, number]; readonly label: string }
  readonly checks: readonly [Check, ...Check[]]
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
const searchField = [80, 90] as const
const searchLabel = "Find a run"

const inspect = (first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "inspect" }, checks: [first, ...rest] }]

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

const groups = ["Awaiting you", "Running", "Queued", "Failed", "Done"] as const
const inventoryGroups = groups.map(group => contains("runList", group + (group === "Done" ? " (2)" : " (1)")))
const runningRow = "prune the hedge"
const surveyedRow = "survey the greenhouse"
const otherRow = "count the apple"
const meadowRow = "mow the meadow"
const reportHeading = "Greenhouse survey"
const reportBody = "The south vent needs a new latch."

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
  "ORC-4": {
    driver: "visual", situation: "run-died", steps: [
      clickPoint(agentsTab, "Agents", contains("firstRunGroup", "Failed (1)"),
        omits("runList", "Could not read the runs"), omits("runList", "Could not reread the runs")),
      inspect(contains("firstRunGroup", "Failed (1)"), once("runList", catalogueRun))
    ]
  },
  "ORC-21": {
    driver: "visual", situation: "agents-inventory", steps: [
      clickPoint(agentsTab, "Agents", contains("runList", runningRow), ...inventoryGroups),
      [...click(["runList", "Running (1)"], contains("runList", "Running (1)"), omits("runList", runningRow),
        contains("runList", surveyedRow)),
        ...click(["runList", "Running (1)"], contains("runList", runningRow))]
    ]
  },
  "ORC-22": {
    driver: "visual", situation: "agents-inventory", stage: "before", steps: [
      [...clickPoint(agentsTab, "Agents", contains("runs", surveyedRow), contains("runs", runningRow)),
        { input: { kind: "type", point: searchField, label: searchLabel, text: "Survey the greenhouse" },
          checks: [contains("runs", surveyedRow), omits("runs", runningRow)] }],
      [{ input: { kind: "clear", point: searchField, label: searchLabel },
        checks: [contains("runs", surveyedRow), contains("runs", runningRow)] }]
    ]
  },
  "ORC-24": {
    driver: "visual", situation: "agents-inventory", steps: [
      [...clickPoint(agentsTab, "Agents", contains("runList", surveyedRow)),
        ...click(["runList", surveyedRow], contains("reportTab", "Report"), contains("report", reportBody),
          { kind: "larger", target: ["report", reportHeading], neighbor: ["report", reportBody] })]
    ]
  },
  "ORC-48": {
    driver: "visual", situation: "agents-empty", steps: [
      clickPoint(agentsTab, "Agents", contains("runList", "No runs on this machine yet"),
        { kind: "blank", region: "emptyRows", element: "Run and queued task rows" },
        ...groups.map(group => omits("runList", group)))
    ]
  },
  "ORC-51": {
    driver: "visual", situation: "run-died", steps: [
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
    driver: "visual", situation: "run-died-unknown", steps: [
      clickPoint(inboxIcon, "Inbox", contains("inbox", "Run failed")),
      inspect(contains("inbox", "Cause unknown"), contains("inbox", "Rerun"), contains("inboxClose", "Leave task closed"),
        omits("inbox", evidence)),
      click(["inbox", technical], contains("inbox", evidence), contains("inbox", "fixture-unknown"), omits("inbox", queue))
    ]
  },
  "ORC-53": {
    driver: "visual", situation: "decider-escalated", steps: [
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
    driver: "visual", situation: "thread-answered", steps: [
      clickPoint(agentsTab, "Agents", contains("runs", springRun)),
      click(["runs", springRun], contains("runHeader", "fixture-answered")),
      clickPoint(threadTab, "Thread", contains("thread", answer), omits("thread", question), omits("thread", send)),
      clickPoint([433, 236], "Recorded choice", contains("thread", question),
        { kind: "radio", target: ["recordedChoice", chosen], active: true })
    ]
  },
  "ORC-59": {
    driver: "visual", situation: "agents-inventory", steps: [
      [...clickPoint(agentsTab, "Agents", contains("projectSelection", "All"), contains("runList", surveyedRow),
        contains("runList", meadowRow), omits("runList", otherRow)),
        ...click(["projectSelection", "All"], contains("gardenChoice", "garden"), contains("allRunsChoice", "All runs")),
        ...click(["gardenChoice", "garden"], contains("projectSelection", "garden"), contains("runList", surveyedRow),
          omits("runList", meadowRow), omits("runList", otherRow))],
      [...click(["projectSelection", "garden"], contains("allRunsChoice", "All runs")),
        ...click(["allRunsChoice", "All runs"], contains("projectSelection", "All runs"), contains("runList", otherRow),
          contains("runList", surveyedRow), contains("runList", meadowRow))]
    ]
  },
  "ORC-60": {
    driver: "visual", situation: "reviewer-wait", steps: [
      clickPoint(agentsTab, "Agents", failed, omits("runs", "event"), ...stoppedRuns.map(({ task }) => once("runs", task))),
      [...click(["runs", roses.row], contains("runHeader", roses.id)),
        ...clickPoint(threadTab, "Thread", once("thread", "Run failed"), contains("thread", quota))],
      clickPoint(inboxIcon, "Inbox", contains("inbox", "Run failed"), contains("inbox", quota))
    ]
  },
  "ORC-61": {
    driver: "visual", situation: "reviewer-wait", steps: [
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
