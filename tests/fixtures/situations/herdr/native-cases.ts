import type { SituationId, Stage } from "../manifest"
import { caseId as pilotId, pilotSteps, situation as pilotSituation, stage as pilotStage } from "./pilot"

export const lineRegions = {
  threadClose: [461, 396, 587, 414],
  inboxClose: [239, 359, 363, 377],
  recommendationLabel: [408, 379, 500, 394],
  recommendedChoice: [236, 376, 401, 397],
  springQuestion: [203, 225, 494, 245],
  springContextEnd: [203, 343, 494, 364],
  inboxSend: [1094, 495, 1182, 514],
  recordedChoice: [483, 350, 590, 369],
  waiting: [193, 149, 313, 174],
  emptyDecisions: [193, 217, 350, 243],
  firstQuestion: [204, 224, 415, 246],
  secondQuestion: [204, 535, 415, 558],
  updateDetails: [204, 478, 870, 499]
} as const

export const regions = {
  ...lineRegions,
  runs: [5, 120, 359, 420],
  failedRun: [46, 194, 274, 225],
  runHeader: [375, 70, 1380, 161],
  thread: [375, 200, 1392, 888],
  inbox: [180, 64, 1220, 888],
  inboxBadge: [1311, 29, 1327, 42],
  waitingCount: [314, 151, 343, 169]
} as const

type Region = keyof typeof regions
type Target = readonly [region: Region, label: string]
type Check =
  | { readonly kind: "contains" | "omits" | "once" | "clipboard"; readonly target: Target }
  | { readonly kind: "beside"; readonly target: Target; readonly neighbor: Target }
  | { readonly kind: "radio" | "button"; readonly target: Target; readonly active: boolean }
  | { readonly kind: "badge"; readonly text: "1" | "9+" | null }
  | { readonly kind: "count"; readonly region: "waitingCount"; readonly label: string; readonly value: number }

export interface VisualFrame {
  readonly input: { readonly kind: "inspect" } | { readonly kind: "click" | "copy"; readonly target: Target }
    | { readonly kind: "clickPoint"; readonly point: readonly [number, number]; readonly label: string }
  readonly checks: readonly [Check, ...Check[]]
}

interface VisualCase {
  readonly driver: "visual"
  readonly situation: SituationId
  readonly landing?: "inbox"
  readonly steps: readonly (readonly VisualFrame[])[]
}

const contains = (region: Region, label: string): Check => ({ kind: "contains", target: [region, label] })
const omits = (region: Region, label: string): Check => ({ kind: "omits", target: [region, label] })
const click = (target: Target, first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "click", target }, checks: [first, ...rest] }]
const clickPoint = (point: readonly [number, number], label: string, first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "clickPoint", point, label }, checks: [first, ...rest] }]

const agentsTab = [192, 44] as const
const inboxIcon = [1312, 44] as const
const threadTab = [410, 178] as const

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

const visualCases = {
  "ORC-51": {
    driver: "visual", situation: "run-died", steps: [
      clickPoint(agentsTab, "Agents", contains("failedRun", catalogueRun)),
      click(["failedRun", catalogueRun], contains("runHeader", "fixture-died"), contains("runs", "Failed")),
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
      clickPoint(inboxIcon, "Inbox", contains("springQuestion", question)),
      inspect(contains("springContextEnd", "Both options leave the same prices in place"),
        { kind: "beside", target: ["recommendedChoice", recommend], neighbor: ["recommendationLabel", "Recommended"] },
        { kind: "radio", target: ["recommendedChoice", recommend], active: false },
        { kind: "button", target: ["inboxSend", send], active: false }),
      click(["recommendedChoice", recommend], { kind: "radio", target: ["recommendedChoice", recommend], active: true },
        { kind: "button", target: ["inboxSend", send], active: true }, contains("springQuestion", question))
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
  }
} as const satisfies Readonly<Record<string, VisualCase>>

const pilot = { driver: "pilot", situation: pilotSituation, stage: pilotStage, steps: pilotSteps } as const
type Start = typeof pilot | (VisualCase & { readonly stage: Stage })

const scene = (situation: SituationId, stage: Stage, ...steps: VisualCase["steps"]): Start =>
  ({ driver: "visual", situation, stage, steps })

const openInbox = (first: Check, ...rest: Check[]) => clickPoint(inboxIcon, "Inbox", first, ...rest)
const waitingHeading = contains("waiting", "Waiting on you")
const waitingCount = (value: number): Check => ({ kind: "count", region: "waitingCount", label: "Waiting on you count", value })
const noWaiting = waitingCount(0)
const runFailed = "Run failed"
const emptyWaiting = contains("inbox", "No task awaits you")
const noDecisions = contains("emptyDecisions", "Agent decisions 0")
const decision = "Use the greenhouse"
const updateProblem = "could not update"

const inboxCases = {
  "ORC-5": [
    scene("run-died", "before", openInbox(noWaiting, omits("inbox", runFailed))),
    scene("run-died", "after", openInbox(waitingCount(1),
      { kind: "once", target: ["inbox", runFailed] }))
  ],
  "ORC-6": [
    scene("update-failed", "before", openInbox(contains("updateDetails", updateProblem))),
    scene("update-failed", "after", openInbox(noWaiting, omits("inbox", updateProblem)))
  ],
  "ORC-7": [
    scene("decider-escalated", "before", openInbox(noWaiting, omits("inbox", question))),
    scene("decider-escalated", "after", openInbox(waitingCount(1),
      { kind: "once", target: ["inbox", question] }))
  ],
  "ORC-39": [{
    driver: "visual", situation: "decider-escalated", stage: "before", landing: "inbox",
    steps: [inspect(noWaiting, { kind: "badge", text: null })]
  }],
  "ORC-40": [{
    driver: "visual", situation: "inbox-questions", stage: "after", landing: "inbox",
    steps: [inspect(waitingCount(10), { kind: "badge", text: "9+" })]
  }],
  "ORC-41": [scene("inbox-questions", "before", openInbox(
    contains("firstQuestion", "Where should the tulips go?"),
    contains("secondQuestion", "Where should the roses go?")
  ))],
  "ORC-42": [scene("inbox-decision", "after",
    openInbox(contains("inbox", "Agent decisions 1"), contains("inbox", decision)),
    [
      ...click(["inbox", decision], contains("inbox", "Current answer"), contains("inbox", decision)),
      ...click(["inbox", "Back"], noDecisions, omits("inbox", decision))
    ]
  )],
  "ORC-49": [scene("decider-escalated", "before", openInbox(waitingHeading, noWaiting, emptyWaiting,
    noDecisions, contains("inbox", "No new agent decisions")))],
  "ORC-50": [{
    driver: "visual", situation: "decider-escalated", stage: "after", landing: "inbox",
    steps: [inspect(waitingCount(1), { kind: "badge", text: "1" })]
  }]
} as const satisfies Readonly<Record<string, readonly Start[]>>

const registry = new Map<string, readonly Start[]>([
  [pilotId, [pilot]],
  ...Object.entries(inboxCases),
  ...Object.entries(visualCases).map(([id, visual]): [string, readonly Start[]] => [id, [{ ...visual, stage: "after" }]])
])

export const nativeCaseIds = [...registry.keys()]
export const nativeStarts = (id: string): readonly (Start & { readonly offset: number })[] => {
  const starts = registry.get(id)
  if (starts === undefined) throw new Error("No native automation for " + id + ".")
  let offset = 0
  return starts.map(start => {
    const numbered = { ...start, offset }
    offset += start.steps.length
    return numbered
  })
}

export const nativeSteps = (id: string): readonly (readonly unknown[])[] =>
  nativeStarts(id).flatMap<readonly unknown[]>(start => start.steps)
