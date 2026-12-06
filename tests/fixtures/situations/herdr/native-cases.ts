import type { Stage } from "../manifest"
import { readFailure } from "../routes"
import { backlogCases } from "./backlog-cases"
import { changesCases } from "./changes-case"
import { agentsRefreshMs, inboxRefreshMs, refreshSlackMs } from "./refresh-timing"
import { inboxCases } from "./inbox-cases"
import { keybindingCases } from "./keybinding-cases"
import { chatCases } from "./chat-cases"
import { resourcesCases } from "./resources-cases"
import { caseId as pilotId, pilotSteps, situation as pilotSituation, stage as pilotStage } from "./pilot"
import { click, clickPoint, contains, inPhase, inspect, omits, once, visual, type Check, type VisualCase, type VisualFrame } from "./visual-case"

const agentsTab = [192, 44] as const
const inboxIcon = [1312, 44] as const
const threadTab = [410, 178] as const
const searchField = [80, 90] as const
const searchLabel = "Find a run"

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
const retryBeforeRefreshMs = 1_500

const groups = ["Awaiting you", "Running", "Queued", "Failed", "Done"] as const
const inventoryGroups = groups.map(group => contains("runList", group + (group === "Done" ? " (2)" : " (1)")))
const runningRow = "prune the hedge"
const surveyedRow = "survey the greenhouse"
const otherRow = "count the apple"
const meadowRow = "mow the meadow"
const reportHeading = "Greenhouse survey"
const reportBody = "The south vent needs a new latch."

const settingsIcon = [1376, 44] as const
const openSettings = clickPoint(settingsIcon, "Settings", contains("settingsSidebar", "Files"))[0]
const settingsReadShowsCauseNotPath = visual("settings-read", [
  clickPoint(settingsIcon, "Settings", contains("view", readFailure), omits("view", "PATH"))
])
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
  "ORC-4": visual("run-died", [
    clickPoint(agentsTab, "Agents", contains("firstRunGroup", "Failed (1)"),
      omits("runList", "Could not read the runs"), omits("runList", "Could not reread the runs")),
    inspect(contains("firstRunGroup", "Failed (1)"), once("runList", catalogueRun))
  ]),
  "ORC-23": visual("agents-refresh", [
    clickPoint(agentsTab, "Agents", contains("runs", catalogueRun), omits("runs", runsRereadFailed)),
    inPhase(1, agentsRefreshMs + refreshSlackMs, inspect(contains("runs", runsRereadFailed), contains("runs", catalogueRun))),
    inPhase(2, retryBeforeRefreshMs, click(["runsRetry", "Retry"], omits("runs", runsRereadFailed), contains("runs", catalogueRun)))
  ]),
  "ORC-44": visual("agents-read", [
    clickPoint(agentsTab, "Agents", contains("runs", runsFailed), contains("runs", "exited 1"), omits("runs", catalogueRun))
  ]),
  "ORC-45": visual("inbox-read", [
    clickPoint(inboxIcon, "Inbox", contains("inbox", "orc attention --json exited 1"), contains("inbox", lockedHome), omits("inboxView", question))
  ]),
  "ORC-46": settingsReadShowsCauseNotPath,
  "ORC-62": visual("agents-read", [
    clickPoint(agentsTab, "Agents", contains("runs", "Reading the runs"), omits("runs", runsFailed), omits("runs", catalogueRun))
  ], "before"),
  "ORC-63": visual("agents-missing", [
    clickPoint(agentsTab, "Agents", contains("runs", runsFailed), contains("runs", cannotStart), omits("runs", catalogueRun))
  ], "before"),
  "ORC-64": visual("inbox-read", [
    clickPoint(inboxIcon, "Inbox", contains("inbox", "Reading the inbox"), omits("inboxView", question), omits("inboxView", "exited 1"))
  ], "before"),
  "ORC-65": visual("inbox-missing", [
    clickPoint(inboxIcon, "Inbox", contains("inbox", cannotStart), omits("inboxView", question))
  ], "before"),
  "ORC-66": visual("inbox-refresh", [
    clickPoint(inboxIcon, "Inbox", contains("inbox", question)),
    inPhase(1, inboxRefreshMs + refreshSlackMs, inspect(contains("inbox", "orc attention --json exited 1"), contains("inbox", lockedHome))),
    inPhase(2, inboxRefreshMs + refreshSlackMs, inspect(contains("inbox", question), omits("inboxView", "exited 1")))
  ]),
  "ORC-68": visual("settings-read", [
    clickPoint(settingsIcon, "Settings", contains("settingsReadStatus", "Reading local Orc settings"),
      { kind: "blank", region: "settingsFileList", element: "Settings file list" })
  ], "before"),
  "ORC-11": visual("run-died", [
    selectSettings("Files", contains("settingsSidebar", "Beat status"), contains("settingsSidebar", "Dispatch"), ...fileChecks)
  ], "before"),
  "ORC-32": visual("run-died", [selectSettings("Files", ...fileChecks)], "before"),
  "ORC-33": visual("settings-waits", [
    selectSettings("Beat status", contains("reportBadge", "No recent report"))
  ], "before"),
  "ORC-34": visual("settings-waits", [
    selectSettings("Beat status", { kind: "once", target: ["waitGroups", "An account credential was unavailable."] },
      contains("waitTaskOneTitle", "Prune the pear trees"), contains("waitTaskOneId", "garden-1"),
      contains("waitTaskTwoTitle", "Sow the spring peas"), contains("waitTaskTwoId", "garden-2"))
  ]),
  "ORC-35": visual("settings-dispatch", [
    selectSettings("Dispatch",
      { kind: "beside", target: ["firstMachine", "fixture-relay"], neighbor: ["firstMachine", "Priority 1"] },
      dispatchPriority(2),
      { kind: "beside", target: ["thirdMachine", "fixture-spare"], neighbor: ["thirdMachine", "No priority"] })
  ], "before"),
  "ORC-36": visual("settings-dispatch", [
    selectSettings("Dispatch", dispatchPriority(2)),
    [{ input: { kind: "refreshSettings", target: ["settingsRefresh", "Refresh"] }, checks: [dispatchPriority(3)] }]
  ], "before"),
  "ORC-21": visual("agents-inventory", [
    clickPoint(agentsTab, "Agents", contains("runList", runningRow), ...inventoryGroups),
    [...click(["runList", "Running (1)"], contains("runList", "Running (1)"), omits("runList", runningRow),
      contains("runList", surveyedRow)),
      ...click(["runList", "Running (1)"], contains("runList", runningRow))]
  ]),
  "ORC-22": visual("agents-inventory", [
    [...clickPoint(agentsTab, "Agents", contains("runs", surveyedRow), contains("runs", runningRow)),
      { input: { kind: "type", point: searchField, label: searchLabel, text: "Survey the greenhouse" },
        checks: [contains("runs", surveyedRow), omits("runs", runningRow)] }],
    [{ input: { kind: "clear", point: searchField, label: searchLabel },
      checks: [contains("runs", surveyedRow), contains("runs", runningRow)] }]
  ], "before"),
  "ORC-24": visual("agents-inventory", [
    [...clickPoint(agentsTab, "Agents", contains("runList", surveyedRow)),
      ...click(["runList", surveyedRow], contains("reportTab", "Report"), contains("report", reportBody),
        { kind: "larger", target: ["report", reportHeading], neighbor: ["report", reportBody] })]
  ]),
  "ORC-48": visual("agents-empty", [
    clickPoint(agentsTab, "Agents", contains("runList", "No runs on this machine yet"),
      { kind: "blank", region: "emptyRows", element: "Run and queued task rows" },
      ...groups.map(group => omits("runList", group)))
  ]),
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
    clickPoint(inboxIcon, "Inbox", contains("inboxQuestion", question)),
    inspect(contains("springContextEnd", "Both options leave the same prices in place"),
      { kind: "beside", target: ["recommendedChoice", recommend], neighbor: ["recommendationLabel", "Recommended"] },
      { kind: "radio", target: ["recommendedChoice", recommend], active: false },
      { kind: "button", target: ["inboxSend", send], active: false }),
    click(["recommendedChoice", recommend], { kind: "radio", target: ["recommendedChoice", recommend], active: true },
      { kind: "button", target: ["inboxSend", send], active: true }, contains("inboxQuestion", question))
  ]),
  "ORC-54": visual("thread-answered", [
    clickPoint(agentsTab, "Agents", contains("runs", springRun)),
    click(["runs", springRun], contains("runHeader", "fixture-answered")),
    clickPoint(threadTab, "Thread", contains("thread", answer), omits("thread", question), omits("thread", send)),
    clickPoint([433, 236], "Recorded choice", contains("thread", question),
      { kind: "radio", target: ["recordedChoice", chosen], active: true })
  ]),
  "ORC-59": visual("agents-inventory", [
    [...clickPoint(agentsTab, "Agents", contains("projectSelection", "All"), contains("runList", surveyedRow),
      contains("runList", meadowRow), omits("runList", otherRow)),
      ...click(["projectSelection", "All"], contains("gardenChoice", "garden"), contains("allRunsChoice", "All runs")),
      ...click(["gardenChoice", "garden"], contains("projectSelection", "garden"), contains("runList", surveyedRow),
        omits("runList", meadowRow), omits("runList", otherRow))],
    [...click(["projectSelection", "garden"], contains("allRunsChoice", "All runs")),
      ...click(["allRunsChoice", "All runs"], contains("projectSelection", "All runs"), contains("runList", otherRow),
        contains("runList", surveyedRow), contains("runList", meadowRow))]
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
  [pilotId, pilot], ...Object.entries(visualCases), ...Object.entries(backlogCases), ...Object.entries(inboxCases),
  ...Object.entries(resourcesCases), ...Object.entries(keybindingCases), ...Object.entries(chatCases), ...Object.entries(changesCases)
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
