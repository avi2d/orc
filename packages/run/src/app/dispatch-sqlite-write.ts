import { Result } from "effect"
import { type DispatchStore, type DispatchTransaction, type QuestionRecord, type StoreResult, type TaskDisplay, type TaskRecord } from "../entities/dispatch-store/index"
import { closeTask } from "../shared/dispatch-rules/index"
import { refuse, taskById, tasksInOrder } from "./dispatch-sqlite-records"

export type WaitingTask = TaskRecord & { readonly state: { readonly kind: "waiting" } }
export const waiting = (task: TaskRecord, action: string, allowDecision = false): StoreResult<WaitingTask> =>
  task.state.kind !== "waiting" ? refuse(task.taskId + " is " + task.state.kind + ", and only a new task " + action)
    : task.kind === "decision" && !allowDecision ? refuse(task.taskId + " is a decision, so it cannot " + action)
    : Result.succeed({ ...task, state: task.state })

export const withRevision = <A>(store: DispatchStore, expected: TaskRecord, write: (tx: DispatchTransaction, task: TaskRecord) => StoreResult<A>): StoreResult<A> =>
  store.transaction((tx) => Result.gen(function*() {
    const task = yield* tx.getTask(expected)
    if (task === null || task.revision !== expected.revision) return yield* refuse("Task revision changed: " + expected.taskId)
    return yield* write(tx, task)
  }))

export const update = <A>(store: DispatchStore, id: string, write: (tx: DispatchTransaction, fresh: TaskRecord) => StoreResult<A>): StoreResult<A> =>
  Result.flatMap(taskById(store, id), (expected) => withRevision(store, expected, write))

type Closed = Extract<TaskRecord["state"], { readonly kind: "closed" }>
export const commitClose = (tx: DispatchTransaction, task: TaskRecord, outcome: Omit<Closed, "kind">, display: TaskDisplay): StoreResult<void> =>
  Result.gen(function*() {
    const questions = yield* tx.listQuestions(task.taskId)
    const attempt = task.state.kind !== "assigned" ? null : yield* tx.getAttempt({ ...task, attemptId: task.state.attemptId })
    const closed = closeTask(task, task.revision, outcome, questions, attempt)
    if (closed.kind !== "closed") return yield* refuse(task.taskId + " cannot close: " + closed.reason)
    yield* tx.updateTask(task.revision, closed.task) // The store withdraws open questions in this same update.
    yield* tx.putTaskDisplay(task.taskId, display)
  })

export const dropRefusal = (task: TaskRecord, all: ReadonlyArray<TaskRecord>): string | null => {
  const children = all.filter((candidate) => candidate.state.kind !== "closed" && candidate.parent?.taskId === task.taskId)
  if (children.length > 0) return task.taskId + " has open children: " + children.map(({ taskId }) => taskId).join(", ")
  return dependencyRefusal(task, all)
}

export const dependencyRefusal = (task: TaskRecord, all: ReadonlyArray<TaskRecord>): string | null => {
  const blocked = all.filter((candidate) => candidate.state.kind !== "closed" && candidate.dependsOn.some(({ taskId, homeId }) => taskId === task.taskId && homeId === task.homeId))
  return blocked.length === 0 ? null : blocked.map(({ taskId }) => taskId).join(", ") + " waits on " + task.taskId + ", so change that with orc backlog depend first"
}

export const drop = (store: DispatchStore, id: string, reason: string, at: string): StoreResult<string> =>
  update(store, id, (tx, task) => Result.gen(function*() {
    yield* waiting(task, "drops", true)
    if (task.parent !== null) return yield* refuse(id + " is a child of " + task.parent.taskId + ", so take it out of its plan with orc backlog plan " + task.parent.taskId + " --drop " + id)
    const blocked = dropRefusal(task, yield* tasksInOrder(tx))
    if (blocked !== null) return yield* refuse(blocked)
    const { releasedHold: _hold, ...display } = (yield* tx.taskDisplay(id)) ?? {}
    yield* commitClose(tx, task, { outcome: "dropped", reason }, { ...display, closedAt: at })
    return "dropped " + id + ": " + reason
  }))

export const insertQuestion = (tx: DispatchTransaction, task: TaskRecord, questionId: string, questionRevision: number, text: string): StoreResult<QuestionRecord> => {
  const record = {
    schema: "orc.question.v1", homeId: task.homeId, taskId: task.taskId, questionId, questionRevision,
    attemptId: task.state.kind === "assigned" ? task.state.attemptId : null, text, state: { kind: "open" }
  } satisfies QuestionRecord
  return Result.map(tx.insertQuestion(record), () => record)
}
