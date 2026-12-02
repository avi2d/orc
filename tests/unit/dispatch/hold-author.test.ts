import { expect, test } from "bun:test"
import type { Hold, TaskRecord } from "../../../packages/run/src/entities/backlog/index"
import { threadEntries } from "../../../packages/run/src/features/task-thread/thread"
import { backlogJson, type BacklogView } from "../../../packages/run/src/widgets/beat/board"
import { taskDetails } from "../../../packages/herdr-app/src/task-guard"
import { inboxItems } from "../../../packages/herdr-app/src/inbox"

const hold: Hold = { reason: "Wait for guidance", until: null, at: "2026-12-01T15:59:00.000Z", questions: [], answer: null }
const task: TaskRecord = {
  spec: { id: "orc-265", title: "Fix the task", project: "orc", kind: "ship", internal: false, machine: null, parent: null, split: null, dependsOn: [], priority: null, created: "2026-12-01T15:00:00.000Z", body: "# Fix the task\n" },
  hold, parked: null, state: { kind: "new" }
}
const project = (record: TaskRecord) => backlogJson({
  tasks: [record], events: [], projects: { kind: "read", projects: [] }, room: { kind: "read", room: [] },
  merged: new Set(), prStates: new Map(), beatWaits: null, deciderOwns: () => false
} satisfies BacklogView)

test.each([
  { label: "repeat", reason: "Resuming would repeat the answers", repeat: true, who: "beat" },
  { label: "failed-start", reason: "The resume failed to start twice", repeat: true, who: "beat" },
  { label: "owner", reason: "Wait for the merge", repeat: false, who: "user" }
] as const)("a $label hold keeps Orc's author through backlog JSON and Inbox instead of becoming the owner", ({ reason, repeat, who }) => {
  const record = { ...task, hold: { ...hold, reason, repeat } }
  const json = project(record)
  expect(json.tasks[0]?.hold).toMatchObject({ who })
  expect(threadEntries(record, [], []).find((entry) => entry.kind === "hold")).toMatchObject({ who })
  const parsed = taskDetails(JSON.parse(JSON.stringify(json)), "$")
  if (parsed.kind !== "ok") throw new Error(parsed.reason)
  expect(inboxItems(parsed.value, [])).toMatchObject([{ kind: "hold", who }])
})

test("a historical beat hold stays the beat's after an owner hold replaces it", () => {
  const record = { ...task, hold: { ...hold, history: [{
    ...hold, at: "2026-12-01T15:50:00.000Z", repeat: true,
    answer: { words: "Retry", at: "2026-12-01T15:55:00.000Z", decider: "owner" as const }
  }] } }
  expect(threadEntries(record, [], []).filter((entry) => entry.kind === "hold").map((entry) => entry.who)).toEqual(["beat", "user"])
})

test.each([undefined, null, "worker", "owner", 1])("the App refuses an invalid hold author %s instead of inventing one", (who) => {
  const json = project(task)
  const tasks = json.tasks.map((record) => ({ ...record, hold: { ...record.hold, who } }))
  expect(taskDetails({ ...json, tasks }, "$").kind).toBe("refused")
})
