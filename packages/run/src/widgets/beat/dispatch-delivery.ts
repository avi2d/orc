import { Equal, Result } from "effect"
import type { DispatchTransaction } from "../../entities/dispatch-store/index"
import type { AdapterRequestV1, AdapterResponseV1 } from "../../shared/dispatch-contract/index"
import { type DispatchAttempt, observedQuestion } from "./dispatch-attempt"

export type RunnerRequest = typeof AdapterRequestV1.Type
export type RunnerReply = typeof AdapterResponseV1.Type
export type RunnerCommand = RunnerRequest["commands"][number]

const isEnqueue = (command: RunnerCommand) => command.kind === "execute" && command.operation === "enqueue"

export const runnerForCommand = (tx: DispatchTransaction, command: RunnerCommand) => Result.gen(function*() {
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

export const acceptRunnerResult = (
  tx: DispatchTransaction, command: RunnerCommand, result: RunnerReply["results"][number]
) => Result.gen(function*() {
  if (!Equal.equals(command.key, result.key)) return false
  if (result.outcome.status === "rejected" || result.outcome.status === "unsupported") {
    const { key } = command
    if (isEnqueue(command) && key.attemptId !== null) {
      const attempt = yield* tx.getAttempt({ ...key, attemptId: key.attemptId })
      if (attempt?.state.kind === "reserved") {
        yield* tx.updateAttempt(attempt.revision, {
          ...attempt, revision: attempt.revision + 1,
          state: { kind: "finished", outcome: "failed", reason: result.outcome.reason }
        })
        const task = yield* tx.getTask(key)
        if (task?.state.kind === "assigned" && task.state.attemptId === attempt.attemptId) {
          const transient = result.outcome.status === "rejected" && result.outcome.reason === "No slot is available for this attempt"
          const reference = { questionId: `enqueue-${attempt.attemptId}`, questionRevision: 1 }
          if (!transient) {
            yield* tx.insertQuestion({
              schema: "orc.question.v1", homeId: task.homeId, taskId: task.taskId, attemptId: null,
              ...reference, text: result.outcome.reason, state: { kind: "open" }
            })
          }
          yield* tx.updateTask(task.revision, {
            ...task, revision: task.revision + 1, state: { kind: "waiting" },
            hold: transient ? task.hold : {
              reason: result.outcome.reason, until: null, at: null, repeat: false, questions: [reference]
            }
          })
        }
      }
    }
    return true
  }
  if (result.outcome.status === "unknown") return true
  const value = result.outcome.value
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
