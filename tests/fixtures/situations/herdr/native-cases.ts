import type { Stage } from "../manifest"
import { backlogCases } from "./backlog-cases"
import { caseId as pilotId, pilotSteps, situation as pilotSituation, stage as pilotStage } from "./pilot"
import { click, clickPoint, contains, inspect, omits, visual, type VisualCase } from "./visual-case"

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

const visualCases = {
  "ORC-51": visual("run-died", [
    clickPoint(agentsTab, "Agents", contains("failedRun", catalogueRun)),
    click(["failedRun", catalogueRun], contains("runHeader", "fixture-died"), contains("runs", "Failed")),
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
