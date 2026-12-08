import { taskPr, type TaskRecord } from "../backlog/index"
import type { AttentionItem } from "./attention-item"

type TaskItemKind = Extract<AttentionItem["kind"], "review-question" | "worker-question" | "overdue-wait" | "unasked-question">

export const taskItemKinds: ReadonlySet<AttentionItem["kind"]> = new Set<TaskItemKind>(["review-question", "worker-question", "overdue-wait", "unasked-question"])

const staleTaskItemReasons: Partial<Record<AttentionItem["kind"], string>> = {
  "overdue-wait": "hold no longer waits",
  "unasked-question": "each question it named has an answer or an open item"
}

export const staleItemReason = (item: AttentionItem, task: TaskRecord, live: boolean): string | null => {
  if (taskItemKinds.has(item.kind) && !live) {
    return task.state.kind === "closed" ? "task closed" : staleTaskItemReasons[item.kind] ?? "question no longer asked"
  }
  if (task.state.kind !== "closed") {
    return null
  }
  const prItem = item.kind === "check-red" || item.kind === "pr-ready"
  return item.kind === "failing-command" || item.kind === "machine-unreached" || (prItem && taskPr(task) === null) ? "task closed" : null
}
