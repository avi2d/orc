import { situations } from "../manifest"
import { readFailure } from "../routes"
import { backlogRefreshMs, refreshSlackMs } from "./refresh-timing"
import { beforeAndAfter, click, clickPoint, contains, equals, inPhase, inspect, omits, visual } from "./visual-case"

const plannedTitle = "Label the seed trays"
const planned = contains("boardPlanned", plannedTitle)
const running = contains("boardRunning", "garden-12")
const done = contains("boardDone", "archive-1")
const heldTask = situations["task-held"].task
const held = contains("boardPlanned", heldTask)
const waitStatus = "Waits on garden-4"
const boardShown = contains("boardPlannedHeader", "Planned")
const backlogTab = [112, 44] as const

export const backlogCases = {
  "ORC-3": beforeAndAfter("task-held", [
    clickPoint(backlogTab, "Backlog", held),
    [
      ...click(["boardPlanned", "garden-3"], contains("boardTaskId", "garden-3")),
      ...click(["boardTaskTabs", "Thread"], contains("boardHoldStatus", waitStatus),
        omits("boardThread", "Answer the hold"), omits("boardThread", "Send answer"))
    ]
  ], [[
    ...clickPoint(backlogTab, "Backlog", held),
    ...click(["boardPlanned", "garden-3"], contains("boardTaskId", "garden-3")),
    ...click(["boardTaskTabs", "Thread"], contains("boardThreadEmpty", "Nothing is said on garden-3 yet"),
      omits("boardHoldStatus", waitStatus))
  ]]),
  "ORC-16": visual("board-inventory", [
    clickPoint(backlogTab, "Backlog", boardShown, planned, contains("boardRunningHeader", "Running"), running),
    click(["boardDoneHeader", "Done"], done)
  ]),
  "ORC-17": visual("board-inventory", [
    [
      ...clickPoint(backlogTab, "Backlog", planned, running),
      ...click(["boardDoneHeader", "Done"], done),
      ...clickPoint([142, 86], "garden project", planned, running, omits("boardDone", "archive-1"))
    ],
    clickPoint([81, 86], "All projects", planned, running, done)
  ]),
  "ORC-18": visual("board-inventory", [
    [
      ...clickPoint(backlogTab, "Backlog", planned),
      ...click(["boardPlanned", plannedTitle], contains("boardTaskTitle", plannedTitle),
        contains("boardTaskTabs", "Description"), contains("boardDescription", "Add a label to each tray"))
    ],
    click(["boardPlanned", plannedTitle], planned, omits("boardTaskTabs", "Description"), omits("boardTaskTitle", plannedTitle))
  ]),
  "ORC-19": visual("backlog-task-removed", [
    [
      ...clickPoint(backlogTab, "Backlog", held),
      ...click(["boardPlanned", heldTask], contains("boardTaskId", heldTask), contains("boardTaskTabs", "Description"))
    ],
    [
      ...inPhase(1, backlogRefreshMs + refreshSlackMs, inspect(contains("boardTaskMissing", heldTask + " was not in the latest backlog read"), omits("boardPlanned", heldTask))),
      ...clickPoint([1372, 88], "Close task", boardShown, omits("boardTaskMissing", heldTask))
    ]
  ]),
  "ORC-20": visual("decider-escalated", [
    clickPoint([1312, 44], "Inbox", contains("inboxWaiting", "Waiting on you"),
      contains("inboxQuestion", "When should the spring catalogue go live?")),
    clickPoint(backlogTab, "Backlog", contains("boardAwaitingHeader", "Awaiting you"), contains("boardAwaiting", "garden-5"))
  ]),
  "ORC-43": visual("backlog-read", [
    clickPoint(backlogTab, "Backlog", contains("view", readFailure))
  ]),
  "ORC-47": visual("board-inventory", [
    clickPoint(backlogTab, "Backlog", boardShown, equals("boardBacklogCount", "Backlog count", "0"),
      equals("boardPlannedCount", "Planned count", "0"), equals("boardAwaitingCount", "Awaiting you count", "0"),
      equals("boardRunningCount", "Running count", "0"), equals("boardDoneCount", "Done count", "0"))
  ], "before"),
  "ORC-58": visual("board-inventory", [
    [
      ...clickPoint(backlogTab, "Backlog", planned),
      ...click(["boardPlannedHeader", "Planned"], contains("boardFoldedAwaitingHeader", "Awaiting you"),
        omits("boardPlanned", plannedTitle))
    ],
    click(["boardPlannedHeader", "Planned"], contains("boardAwaitingHeader", "Awaiting you"), planned)
  ]),
  "ORC-67": visual("backlog-read", [
    clickPoint(backlogTab, "Backlog", contains("boardReadStatus", "Reading the backlog"),
      { kind: "blank", region: "boardLanes", element: "Backlog lanes" })
  ], "before")
}
