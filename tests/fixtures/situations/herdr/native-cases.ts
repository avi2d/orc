import type { Check, Region, Target, VisualCase, VisualFrame, VisualStep } from "./case-types"
import { resourcesCases } from "./resources-cases"
import { caseId as pilotId, pilotSteps, situation as pilotSituation, stage as pilotStage } from "./pilot"

const contains = (region: Region, label: string): Check => ({ kind: "contains", target: [region, label] })
const omits = (region: Region, label: string): Check => ({ kind: "omits", target: [region, label] })
const once = (region: Region, label: string): Check => ({ kind: "once", target: [region, label] })
const clickFrame = (target: Target, first: Check, ...rest: Check[]): VisualFrame =>
  ({ input: { kind: "click", target }, checks: [first, ...rest] })
const clickPointFrame = (point: readonly [number, number], label: string, first: Check, ...rest: Check[]): VisualFrame =>
  ({ input: { kind: "clickPoint", point, label }, checks: [first, ...rest] })
const click = (target: Target, first: Check, ...rest: Check[]): VisualStep => ({ frames: [clickFrame(target, first, ...rest)] })
const clickPoint = (point: readonly [number, number], label: string, first: Check, ...rest: Check[]): VisualStep =>
  ({ frames: [clickPointFrame(point, label, first, ...rest)] })
const together = (...steps: VisualStep[]): VisualStep => ({ frames: steps.flatMap(({ frames }) => frames) })

const agentsTab = [192, 44] as const
const inboxIcon = [1312, 44] as const
const threadTab = [410, 178] as const

const inspect = (first: Check, ...rest: Check[]): VisualStep =>
  ({ frames: [{ input: { kind: "inspect" }, checks: [first, ...rest] }] })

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

const settingsIcon = [1376, 44] as const
const openSettings = clickPoint(settingsIcon, "Settings", contains("settingsSidebar", "Files"))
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
const selectSettings = (section: "Files" | "Beat status" | "Dispatch", first: Check, ...rest: Check[]): VisualStep =>
  together(openSettings, click(["settingsSidebar", section], first, ...rest))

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
      selectSettings("Beat status", once("waitGroups", "An account credential was unavailable."),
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
      { frames: [{ input: { kind: "refreshSettings", target: ["settingsRefresh", "Refresh"] }, checks: [dispatchPriority(3)] }] }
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
      { frames: [{ input: { kind: "copy", target: ["thread", cause] }, checks: [{ kind: "clipboard", target: ["thread", cause] }] }] }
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
  "ORC-60": {
    driver: "visual", situation: "reviewer-wait", steps: [
      clickPoint(agentsTab, "Agents", failed, omits("runs", "event"), ...stoppedRuns.map(({ task }) => once("runs", task))),
      together(click(["runs", roses.row], contains("runHeader", roses.id)),
        clickPoint(threadTab, "Thread", once("thread", "Run failed"), contains("thread", quota))),
      clickPoint(inboxIcon, "Inbox", contains("inbox", "Run failed"), contains("inbox", quota))
    ]
  },
  "ORC-61": {
    driver: "visual", situation: "reviewer-wait", steps: [
      clickPoint(agentsTab, "Agents", failed, ...stoppedRuns.map(({ row }) => contains("runs", row))),
      together(click(["runs", "Failed 3"], omits("runs", roses.row), ...otherStopped.map(({ row }) => omits("runs", row))),
        click(["runs", "Failed 3"], failed, ...stoppedRuns.map(({ row }) => contains("runs", row)))),
      ...stoppedRuns.map(selectStopped)
    ]
  }
} as const satisfies Readonly<Record<string, VisualCase>>

const pilot = { driver: "pilot", situation: pilotSituation, stage: pilotStage, steps: pilotSteps } as const
const registry: ReadonlyMap<string, typeof pilot | VisualCase> = new Map<string, typeof pilot | VisualCase>([
  [pilotId, pilot], ...Object.entries(visualCases), ...Object.entries(resourcesCases)
])
export const nativeCaseIds = [...registry.keys()]
export const nativeCase = (id: string): typeof pilot | VisualCase => {
  const found = registry.get(id)
  if (found === undefined) throw new Error("No native automation for " + id + ".")
  return found
}
