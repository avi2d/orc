import type { SituationId } from "../manifest"
import { caseId as pilotId, pilotSteps, situation as pilotSituation } from "./pilot"

export const regions = {
  tabs: [0, 24, 600, 70],
  runs: [28, 120, 360, 420],
  runHeader: [375, 70, 1380, 161],
  threadTab: [375, 150, 520, 199],
  thread: [375, 199, 1392, 888],
  inbox: [325, 65, 1075, 888]
} as const

type Region = keyof typeof regions
type Target = readonly [region: Region, label: string]
type Check =
  | { readonly kind: "contains" | "omits" | "once" | "clipboard"; readonly target: Target }
  | { readonly kind: "beside"; readonly target: Target; readonly label: string }
  | { readonly kind: "radio" | "button"; readonly target: Target; readonly active: boolean }

export interface VisualFrame {
  readonly input: { readonly kind: "inspect" } | { readonly kind: "click" | "copy"; readonly target: Target }
  readonly checks: readonly [Check, ...Check[]]
}

interface VisualCase {
  readonly driver: "visual"
  readonly situation: SituationId
  readonly steps: readonly (readonly VisualFrame[])[]
}

const contains = (region: Region, label: string): Check => ({ kind: "contains", target: [region, label] })
const omits = (region: Region, label: string): Check => ({ kind: "omits", target: [region, label] })
const click = (target: Target, first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "click", target }, checks: [first, ...rest] }]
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
      click(["tabs", "Agents"], contains("runs", catalogueRun)),
      click(["runs", catalogueRun], contains("runHeader", "fixture-died"), contains("runs", "Failed")),
      click(["threadTab", "Thread"], { kind: "once", target: ["thread", "Run failed"] }, contains("thread", cause),
        contains("thread", "Rerun after signing in"), contains("thread", "Leave task closed"),
        contains("thread", technical), omits("thread", "orc log"), omits("thread", queue)),
      click(["thread", technical], contains("thread", "orc log fixture-died"), omits("thread", queue)),
      [{ input: { kind: "copy", target: ["thread", cause] }, checks: [{ kind: "clipboard", target: ["thread", cause] }] }]
    ]
  },
  "ORC-52": {
    driver: "visual", situation: "run-died-unknown", steps: [
      click(["tabs", "Inbox"], contains("inbox", "Run failed")),
      inspect(contains("inbox", "Cause unknown"), contains("inbox", "Rerun"), contains("inbox", "Leave task closed"),
        omits("inbox", evidence)),
      click(["inbox", technical], contains("inbox", evidence), contains("inbox", "fixture-unknown"), omits("inbox", queue))
    ]
  },
  "ORC-53": {
    driver: "visual", situation: "decider-escalated", steps: [
      click(["tabs", "Inbox"], contains("inbox", question)),
      inspect(contains("inbox", "Both options leave the same prices in place"),
        { kind: "beside", target: ["inbox", recommend], label: "Recommended" },
        { kind: "radio", target: ["inbox", recommend], active: false },
        { kind: "button", target: ["inbox", send], active: false }),
      click(["inbox", recommend], { kind: "radio", target: ["inbox", recommend], active: true },
        { kind: "button", target: ["inbox", send], active: true }, omits("inbox", "Answer recorded"))
    ]
  },
  "ORC-54": {
    driver: "visual", situation: "thread-answered", steps: [
      click(["tabs", "Agents"], contains("runs", springRun)),
      click(["runs", springRun], contains("runHeader", "fixture-answered")),
      click(["threadTab", "Thread"], contains("thread", answer), omits("thread", question), omits("thread", send)),
      click(["thread", answer], contains("thread", question), { kind: "radio", target: ["thread", chosen], active: true })
    ]
  }
} as const satisfies Readonly<Record<string, VisualCase>>

const pilot = { driver: "pilot", situation: pilotSituation, steps: pilotSteps } as const
const registry: ReadonlyMap<string, typeof pilot | VisualCase> = new Map<string, typeof pilot | VisualCase>([
  [pilotId, pilot], ...Object.entries(visualCases)
])
export const nativeCaseIds = [...registry.keys()]
export const nativeCase = (id: string): typeof pilot | VisualCase => {
  const found = registry.get(id)
  if (found === undefined) throw new Error("No native automation for " + id + ".")
  return found
}
