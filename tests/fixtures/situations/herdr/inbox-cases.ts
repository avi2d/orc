import { refreshSlackMs, inboxRefreshMs } from "./refresh-timing"
import { beforeAndAfter, click, clickPoint, contains, equals, inspect, omits, once, visual, within } from "./visual-case"

const inboxIcon = [1312, 44] as const
const question = "When should the spring catalogue go live?"
const runFailed = "Run failed"
const decision = "Use the greenhouse"
const updateProblem = "could not update"

const openInbox = (...checks: Parameters<typeof clickPoint>[2][]) => {
  const [first, ...rest] = checks
  return clickPoint(inboxIcon, "Inbox", first, ...rest)
}
const waitingCount = (value: number) => equals("waitingCount", "Waiting on you count", String(value))
const noWaiting = waitingCount(0)
const inboxFirstReadMs = inboxRefreshMs + refreshSlackMs
const noDecisions = contains("emptyDecisions", "Agent decisions 0")

export const inboxCases = {
  "ORC-5": beforeAndAfter("run-died",
    [openInbox(noWaiting, omits("inbox", runFailed))],
    [openInbox(waitingCount(1), once("inbox", runFailed))]),
  "ORC-6": beforeAndAfter("update-failed",
    [openInbox(contains("updateDetails", updateProblem))],
    [openInbox(noWaiting, omits("inbox", updateProblem))]),
  "ORC-7": beforeAndAfter("decider-escalated",
    [openInbox(noWaiting, omits("inbox", question))],
    [openInbox(waitingCount(1), once("inbox", question))]),
  "ORC-39": visual("decider-escalated", [
    inspect(noWaiting, { kind: "badge", text: null })
  ], "before", "inbox"),
  "ORC-40": visual("inbox-questions", [
    within(inboxFirstReadMs, inspect(waitingCount(10), { kind: "badge", text: "9+" }))
  ], "after", "inbox"),
  "ORC-41": visual("inbox-questions", [
    openInbox(contains("firstQuestion", "Where should the tulips go?"), contains("secondQuestion", "Where should the roses go?"))
  ], "before"),
  "ORC-42": visual("inbox-decision", [
    openInbox(contains("inbox", "Agent decisions 1"), contains("inbox", decision)),
    [
      ...click(["inbox", decision], contains("inbox", "Current answer"), contains("inbox", decision)),
      ...click(["inbox", "Back"], noDecisions, omits("inbox", decision))
    ]
  ]),
  "ORC-49": visual("decider-escalated", [
    openInbox(contains("inboxWaiting", "Waiting on you"), noWaiting, contains("inbox", "No task awaits you"),
      noDecisions, contains("inbox", "No new agent decisions"))
  ], "before"),
  "ORC-50": visual("decider-escalated", [
    within(inboxFirstReadMs, inspect(waitingCount(1), { kind: "badge", text: "1" }))
  ], "after", "inbox")
}
