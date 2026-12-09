import { Option, Result, Schema } from "effect"
import type { DispatchTransaction, StoreResult } from "../../entities/dispatch-store/index"
import { attemptObjectId } from "../../entities/executor/index"
import { type AttemptV1, EpochMilliseconds, type ObservationV1, QuestionV1 } from "../../shared/dispatch-contract/index"
import { closeTask, reconcileAttempt } from "../../shared/dispatch-rules/index"
import { reportKinds } from "../../shared/lib/index"

export type DispatchAttempt = typeof AttemptV1.Type
type Observation = typeof ObservationV1.Type

const RunnerQuestion = Schema.Struct({
  questionId: QuestionV1.fields.questionId,
  questionRevision: QuestionV1.fields.questionRevision,
  text: QuestionV1.fields.text,
  deadline: Schema.NullOr(EpochMilliseconds)
})
const Execution = Schema.NullOr(Schema.Struct({
  at: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}T/)), log: Schema.NonEmptyString, report: Schema.NullOr(Schema.NonEmptyString)
}))
const RunnerFact = Schema.Union([
  Schema.Struct({
    state: Schema.Literals(["queued", "stashed", "locked", "running", "paused", "waiting-for-answer"]),
    queueId: Schema.NonEmptyString,
    questions: Schema.Array(RunnerQuestion),
    execution: Schema.optionalKey(Execution)
  }),
  Schema.Struct({ state: Schema.Literal("finished"), outcome: Schema.Literals(["succeeded", "failed", "stopped"]), execution: Schema.optionalKey(Execution) })
])
const factOf = Schema.decodeUnknownOption(RunnerFact)

type RunnerFact = typeof RunnerFact.Type
type RunnerQuestion = typeof RunnerQuestion.Type
type ObservedState = Exclude<DispatchAttempt["state"], { kind: "reserved" }>

export const attemptQuery = (attempt: DispatchAttempt): { readonly kind: string; readonly objectId: string } => ({
  kind: "attempt", objectId: attemptObjectId({ ...attempt, schema: "orc.command-key.v1", action: "start-attempt" })
})

export const observedQuestion = (
  tx: DispatchTransaction, attempt: DispatchAttempt, ref: Pick<RunnerQuestion, "questionId" | "questionRevision">
): StoreResult<boolean> => Result.gen(function*() {
  const reading = (yield* tx.getObservation(attemptQuery(attempt)))?.reading
  const fact = reading?.status === "fresh" ? Option.getOrNull(factOf(reading.value)) : null
  return fact !== null && "questions" in fact && fact.questions.some((question) =>
    question.questionId === ref.questionId && question.questionRevision === ref.questionRevision)
})

const attemptState = (fact: RunnerFact): ObservedState | null => {
  switch (fact.state) {
    case "queued": case "stashed": case "locked": return { kind: "queued", queueId: fact.queueId }
    case "running": case "paused": return { kind: "running" }
    case "finished": return { kind: "finished", outcome: fact.outcome, reason: "" }
    case "waiting-for-answer": {
      const blocking = fact.questions.find(({ deadline }) => deadline !== null)
      return blocking === undefined ? null : { kind: "waiting-for-answer", questionId: blocking.questionId, questionRevision: blocking.questionRevision }
    }
  }
}

const syncQuestions = (tx: DispatchTransaction, attempt: DispatchAttempt, questions: ReadonlyArray<RunnerQuestion>, at: string) => Result.gen(function*() {
  const task = yield* tx.getTask(attempt)
  if (task?.state.kind !== "assigned" || task.state.attemptId !== attempt.attemptId) return
  const { homeId, taskId, attemptId } = attempt
  const current = (yield* tx.listOpenQuestions()).filter((question) => question.taskId === taskId && question.attemptId === attemptId)
  const incoming = new Map(questions.map((question) => [question.questionId, question]))
  for (const question of current) {
    const next = incoming.get(question.questionId)
    if (next === undefined || next.questionRevision > question.questionRevision) {
      yield* tx.withdrawQuestion(question, "The runner no longer waits for this question revision")
    } else if (next.questionRevision < question.questionRevision) {
      incoming.delete(question.questionId)
    }
  }
  for (const { questionId, questionRevision, text, deadline } of incoming.values()) {
    const ref = { homeId, taskId, questionId, questionRevision }
    if ((yield* tx.getQuestion(ref)) === null) {
      yield* tx.insertQuestion({ ...ref, schema: "orc.question.v1", attemptId, text, state: { kind: "open" } })
      yield* tx.putQuestionDisplay(ref, { role: "parked", asked: at, blocks: deadline !== null, owner: "user" })
    }
  }
})

type FinishedFact = Extract<RunnerFact, { readonly state: "finished" }>

const verdictOf = (fact: FinishedFact, started: { readonly at: string; readonly log: string } | undefined) => {
  const report = fact.execution?.report ?? null
  if (fact.execution === undefined) return { outcome: "failed", reason: "The executor did not report how the run started", report } as const
  if (started === undefined) return { outcome: "start-failed", reason: "The executor finished before Orc started", report } as const
  if (fact.outcome === "stopped") return { outcome: "stopped", reason: "The executor stopped", report } as const
  if (fact.outcome === "failed") return { outcome: "failed", reason: "The executor failed", report } as const
  return report === null
    ? { outcome: "failed", reason: "The executor succeeded without a report", report } as const
    : { outcome: "done", reason: "The executor wrote the report", report } as const
}

const putExecution = (tx: DispatchTransaction, attempt: DispatchAttempt, fact: RunnerFact, at: string) => Result.gen(function*() {
  const task = yield* tx.getTask(attempt)
  if (task?.state.kind !== "assigned" || task.state.attemptId !== attempt.attemptId) return
  const display = yield* tx.taskDisplay(attempt.taskId)
  if (display?.claim === undefined) return
  const execution = fact.execution
  const started = execution === undefined || execution === null ? display.started : { at: execution.at, log: execution.log }
  if (fact.state !== "finished" || !reportKinds.some((kind) => kind === task.kind)) {
    if (display.started === undefined && started !== undefined) yield* tx.putTaskDisplay(task.taskId, { ...display, started })
    return
  }
  const { outcome, reason, report } = verdictOf(fact, started)
  const questions = yield* tx.listQuestions(task.taskId)
  const closed = closeTask(task, task.revision, { outcome, reason }, questions, attempt)
  if (closed.kind !== "closed") return
  yield* tx.updateTask(task.revision, closed.task)
  yield* tx.putTaskDisplay(task.taskId, {
    ...display, ...(started === undefined ? {} : { started }), ...(report === null ? {} : { report }), closedAt: at
  })
})

// Keep the last usable observation as a watermark. Missing and stale replies do not erase it.
export const reconcileRunnerFact = (
  tx: DispatchTransaction, expected: DispatchAttempt, observation: Observation
): StoreResult<boolean> => Result.gen(function*() {
  const reading = observation.reading
  if (reading.status !== "fresh" || !Number.isFinite(new Date(reading.observedAt).getTime())) return false
  const fact = Option.getOrNull(factOf(reading.value))
  if (fact === null) return false
  const questions = "questions" in fact ? fact.questions : []
  if (new Set(questions.map((question) => question.questionId)).size !== questions.length) return false
  const state = attemptState(fact)
  if (state === null) return false
  const attempt = yield* tx.getAttempt(expected)
  if (attempt === null) return false
  const prior = (yield* tx.getObservation(observation))?.reading
  const reconciled = reconcileAttempt(attempt, expected.revision, prior?.status === "fresh" ? prior.observedAt : null, {
    ...reading, value: { homeId: expected.homeId, taskId: expected.taskId, attemptId: expected.attemptId, state }
  })
  if (reconciled.kind === "updated") {
    yield* tx.updateAttempt(expected.revision, reconciled.attempt)
  } else if (reconciled.kind !== "unchanged" || reconciled.reason !== "same-state") {
    return false
  }
  const at = new Date(reading.observedAt).toISOString()
  yield* syncQuestions(tx, attempt, questions, at)
  yield* putExecution(tx, reconciled.kind === "updated" ? reconciled.attempt : attempt, fact, at)
  return true
})
