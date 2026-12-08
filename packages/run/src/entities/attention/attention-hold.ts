import type { TaskRecord } from "../backlog/index"
import type { Asked, ItemAnswer } from "./attention-item"
import { choice, itemId } from "./attention-ask"

// A hold names the day it is answered by, so its wait passes once that whole day has.
export const holdPassesAt = (until: string): number => {
  const parts = until.split("-").map(Number)
  return parts.length === 3 && parts.every((part) => Number.isInteger(part))
    ? new Date(parts[0], parts[1] - 1, parts[2] + 1).getTime()
    : Number.NaN
}

export const overdueWait = (task: TaskRecord, at: string): { readonly id: string; readonly asked: Asked | null; readonly answer: ItemAnswer | null } | null => {
  const hold = task.hold
  if (hold === null || hold.until === null) {
    return null
  }
  const passed = holdPassesAt(hold.until)
  const generation = hold.history?.length ?? 0
  const id = generation === 0 ? itemId(task.spec.id, "overdue-wait", hold.until) : itemId(task.spec.id, "overdue-wait", hold.until, String(generation))
  const text = "held for the owner: " + hold.reason + ", until " + hold.until + " passed"
  const options = choice(
    "the hold on " + task.spec.id + ": " + hold.reason,
    { text: "answer", outcome: "orc backlog answer " + task.spec.id + " <words> answers the hold, and the task can start" },
    { text: "drop", outcome: "orc backlog drop " + task.spec.id + " <reason> drops the task, and it never starts" }
  )
  const asked: Asked | null = Date.parse(at) >= passed ? { kind: "overdue-wait", task: task.spec.id, text, ...options, asked: new Date(passed).toISOString(), owner: "user" } : null
  return { id, asked, answer: hold.answer }
}
