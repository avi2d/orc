import { Equal, Result } from "effect"
import type { DispatchTransaction, StoreResult } from "../../entities/dispatch-store/index"
import type { AdapterRequestV1, AdapterResponseV1 } from "../../shared/dispatch-contract/index"
import { type DispatchAttempt, observedQuestion } from "./dispatch-attempt"

export type RunnerRequest = typeof AdapterRequestV1.Type
export type RunnerReply = typeof AdapterResponseV1.Type
export type RunnerCommand = RunnerRequest["commands"][number]

const isEnqueue = (command: RunnerCommand) => command.kind === "execute" && command.operation === "enqueue"

export const runnerForCommand = (tx: DispatchTransaction, command: RunnerCommand): StoreResult<string | null> => Result.gen(function*() {
  const { key } = command
  if (key.attemptId === null || (command.kind === "execute" && !isEnqueue(command))) return null
  const attempt = yield* tx.getAttempt({ ...key, attemptId: key.attemptId })
  if (attempt === null || attempt.state.kind === "finished") return null
  const task = yield* tx.getTask(key)
  if (task?.state.kind !== "assigned" || task.state.attemptId !== attempt.attemptId) return null
  if (command.kind === "answer-question") {
    const question = yield* tx.getQuestion({ ...key, questionId: command.questionId, questionRevision: command.questionRevision })
    if (question?.attemptId !== attempt.attemptId || question.state.kind !== "answered" || question.state.words !== command.words) return null
    if (!(yield* observedQuestion(tx, attempt, command))) return null
  }
  return attempt.runnerId
})

const objectValue = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const holdTask = (
  tx: DispatchTransaction, attempt: DispatchAttempt, reason: string, transient: boolean
): StoreResult<void> => Result.gen(function*() {
  const task = yield* tx.getTask(attempt)
  if (task?.state.kind !== "assigned" || task.state.attemptId !== attempt.attemptId) return
  const reference = { questionId: `enqueue-${attempt.attemptId}`, questionRevision: 1 }
  if (!transient) {
    yield* tx.insertQuestion({
      schema: "orc.question.v1", homeId: task.homeId, taskId: task.taskId, attemptId: null,
      ...reference, text: reason, state: { kind: "open" }
    })
  }
  yield* tx.updateTask(task.revision, {
    ...task, revision: task.revision + 1, state: { kind: "waiting" },
    hold: transient ? task.hold : { reason, until: null, at: null, repeat: false, questions: [reference] }
  })
})

const failEnqueue = (
  tx: DispatchTransaction, command: RunnerCommand, status: "rejected" | "unsupported", reason: string
): StoreResult<void> => Result.gen(function*() {
  const { key } = command
  if (!isEnqueue(command) || key.attemptId === null) return
  const attempt = yield* tx.getAttempt({ ...key, attemptId: key.attemptId })
  if (attempt?.state.kind !== "reserved") return
  yield* tx.updateAttempt(attempt.revision, {
    ...attempt, revision: attempt.revision + 1, state: { kind: "finished", outcome: "failed", reason }
  })
  yield* holdTask(tx, attempt, reason, status === "rejected" && reason === "No slot is available for this attempt")
})

export const acceptRunnerResult = (
  tx: DispatchTransaction, command: RunnerCommand, result: RunnerReply["results"][number]
): StoreResult<boolean> => Result.gen(function*() {
  if (!Equal.equals(command.key, result.key)) return false
  if (result.outcome.status === "rejected" || result.outcome.status === "unsupported") {
    yield* failEnqueue(tx, command, result.outcome.status, result.outcome.reason)
    return true
  }
  if (result.outcome.status !== "confirmed") return true
  const value: unknown = result.outcome.value
  if (!objectValue(value)) return false
  if (command.kind === "answer-question") {
    return value.questionId === command.questionId && value.questionRevision === command.questionRevision
  }
  const { key } = command
  if (typeof value.queueId !== "string" || value.queueId.trim() === "" || key.attemptId === null) return false
  const attempt = yield* tx.getAttempt({ ...key, attemptId: key.attemptId })
  if (attempt?.state.kind === "reserved") {
    const state: DispatchAttempt["state"] = { kind: "queued", queueId: value.queueId }
    yield* tx.updateAttempt(attempt.revision, { ...attempt, revision: attempt.revision + 1, state })
  }
  return true
})
