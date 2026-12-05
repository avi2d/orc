import type { Stage } from "../manifest"
import { backlogCases } from "./backlog-cases"
import { caseId as pilotId, pilotSteps, situation as pilotSituation, stage as pilotStage } from "./pilot"
import { click, clickPoint, contains, inspect, omits, once, visual, type VisualCase } from "./visual-case"

const agentsTab = [192, 44] as const
const inboxIcon = [1312, 44] as const
const threadTab = [410, 178] as const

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
  "ORC-51": visual("run-died", [
    clickPoint(agentsTab, "Agents", once("runs", catalogueRun), contains("runs", "Failed")),
    click(["runs", catalogueRun], contains("runHeader", "fixture-died"), contains("runs", "Failed")),
    clickPoint(threadTab, "Thread", { kind: "once", target: ["thread", "Run failed"] }, contains("thread", cause),
      contains("thread", "Rerun after signing in"), contains("threadClose", "Leave task closed"),
      contains("thread", technical), omits("thread", "orc log"), omits("thread", queue)),
    click(["thread", technical], contains("thread", "orc log fixture-died"), omits("thread", queue)),
    [{ input: { kind: "copy", target: ["thread", cause] }, checks: [{ kind: "clipboard", target: ["thread", cause] }] }]
  ]),
  "ORC-52": visual("run-died-unknown", [
    clickPoint(inboxIcon, "Inbox", contains("inbox", "Run failed")),
    inspect(contains("inbox", "Cause unknown"), contains("inbox", "Rerun"), contains("inboxClose", "Leave task closed"),
      omits("inbox", evidence)),
    click(["inbox", technical], contains("inbox", evidence), contains("inbox", "fixture-unknown"), omits("inbox", queue))
  ]),
  "ORC-53": visual("decider-escalated", [
    clickPoint(inboxIcon, "Inbox", contains("inbox", question)),
    inspect(contains("inbox", "Both options leave the same prices in place"),
      { kind: "beside", target: ["inbox", recommend], neighbor: ["recommendationLabel", "Recommended"] },
      { kind: "radio", target: ["inbox", recommend], active: false },
      { kind: "button", target: ["inboxSend", send], active: false }),
    click(["inbox", recommend], { kind: "radio", target: ["inbox", recommend], active: true },
      { kind: "button", target: ["inboxSend", send], active: true }, omits("inbox", "Answer recorded"))
  ]),
  "ORC-54": visual("thread-answered", [
    clickPoint(agentsTab, "Agents", contains("runs", springRun)),
    click(["runs", springRun], contains("runHeader", "fixture-answered")),
    clickPoint(threadTab, "Thread", contains("thread", answer), omits("thread", question), omits("thread", send)),
    clickPoint([433, 236], "Recorded choice", contains("thread", question),
      { kind: "radio", target: ["recordedChoice", chosen], active: true })
  ]),
  "ORC-60": visual("reviewer-wait", [
    clickPoint(agentsTab, "Agents", failed, omits("runs", "event"), ...stoppedRuns.map(({ task }) => once("runs", task))),
    [...click(["runs", roses.row], contains("runHeader", roses.id)),
      ...clickPoint(threadTab, "Thread", once("thread", "Run failed"), contains("thread", quota))],
    clickPoint(inboxIcon, "Inbox", contains("inbox", "Run failed"), contains("inbox", quota))
  ]),
  "ORC-61": visual("reviewer-wait", [
    clickPoint(agentsTab, "Agents", failed, ...stoppedRuns.map(({ row }) => contains("runs", row))),
    [...click(["runs", "Failed 3"], omits("runs", roses.row), ...otherStopped.map(({ row }) => omits("runs", row))),
      ...click(["runs", "Failed 3"], failed, ...stoppedRuns.map(({ row }) => contains("runs", row)))],
    ...stoppedRuns.map(selectStopped)
  ])
}

const pilot = { driver: "pilot", situation: pilotSituation, steps: pilotSteps } as const
const registry: ReadonlyMap<string, typeof pilot | VisualCase> = new Map<string, typeof pilot | VisualCase>([
  [pilotId, pilot], ...Object.entries(visualCases), ...Object.entries(backlogCases)
])
export const nativeCaseIds = [...registry.keys()]
export const nativeCase = (id: string): typeof pilot | VisualCase => {
  const found = registry.get(id)
  if (found === undefined) throw new Error("No native automation for " + id + ".")
  return found
}

export const caseSteps = (selected: ReturnType<typeof nativeCase>): readonly (readonly unknown[])[] =>
  selected.driver === "pilot" ? selected.steps : selected.runs.flatMap(({ steps }) => steps)

export const caseRuns = (
  selected: ReturnType<typeof nativeCase>
): readonly { readonly stage: Stage; readonly steps: readonly (readonly unknown[])[]; readonly offset: number }[] => {
  if (selected.driver === "pilot") return [{ stage: pilotStage, steps: selected.steps, offset: 0 }]
  let offset = 0
  return selected.runs.map(({ stage, steps }) => {
    const run = { stage, steps, offset }
    offset += steps.length
    return run
  })
}
