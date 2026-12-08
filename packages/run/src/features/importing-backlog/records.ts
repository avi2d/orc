import { Result } from "effect"
import { holdPassesAt } from "../../entities/attention/index"
import { BacklogError, type HoldQuestion, type ParkedQuestion, type TaskRecord } from "../../entities/backlog/index"
import type { LegacySnapshot, QuestionRecord, TaskRecord as DispatchTask } from "../../entities/dispatch-store/index"

type Question = HoldQuestion | ParkedQuestion

const failure = (detail: string) => Result.fail(new BacklogError({ detail }))

const splitQuestion = (question: Question) => {
  const { id, text, answer, ...attributes } = question
  if (answer === null) return { id, text, words: null, details: { attributes, answer: null } }
  const { words, ...provenance } = answer
  return { id, text, words, details: { attributes, answer: provenance } }
}

const questionRows = (record: TaskRecord, homeId: string) => {
  const revisions = new Map<string, number>()
  const add = (question: Question, live: boolean) => {
    const { id, text, words, details } = splitQuestion(question)
    const revision = (revisions.get(id) ?? 0) + 1
    revisions.set(id, revision)
    const row: QuestionRecord = {
      schema: "orc.question.v1", homeId, taskId: record.spec.id, attemptId: null,
      questionId: id, questionRevision: revision, text,
      state: words !== null ? { kind: "answered", words }
        : live ? { kind: "open" } : { kind: "withdrawn", reason: "Legacy task or hold closed" }
    }
    return { row, details: { questionId: id, questionRevision: revision, ...details } }
  }
  const live = record.state.kind !== "closed"
  const held = record.hold?.questions.map((question) => add(question, live && record.hold?.answer === null)) ?? []
  const parked = record.parked?.questions.map((question) => add(question, live)) ?? []
  return { held, parked, rows: [...held, ...parked].map(({ row }) => row) }
}

const time = (value: string | null) => value === null ? null
  : /^\d{4}-\d{2}-\d{2}$|(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? Date.parse(value) : NaN

export const convertTask = (record: TaskRecord, homeId: string): Result.Result<
  { task: DispatchTask; rows: Array<QuestionRecord>; details: LegacySnapshot["details"][number] }, BacklogError
> => Result.gen(function*() {
  const { spec, state, hold, parked, ...metadata } = record
  const { id, created, parent, dependsOn, ...fields } = spec
  if (state.kind === "taken" || state.kind === "started") {
    return yield* failure(`${id} is ${state.kind}; settle legacy claims and runs before importing`)
  }
  const createdAt = time(created)
  const heldAt = time(hold?.at ?? null)
  const until = hold === null || hold.until === null ? null : holdPassesAt(hold.until)
  if ([createdAt, heldAt, until].some((date) => date !== null && (!Number.isSafeInteger(date) || date < 0)) || createdAt === null) {
    return yield* failure(`${id} has an invalid or timezone-ambiguous task or hold date`)
  }
  const ref = (taskId: string) => ({ homeId, taskId })
  const { held, parked: review, rows } = questionRows(record, homeId)
  const latest = new Map(rows.map((row) => [row.questionId, row.questionRevision]))
  const stale = rows.find((row) => row.state.kind === "open" && row.questionRevision !== latest.get(row.questionId))
  if (stale !== undefined) return yield* failure(`${id} has conflicting legacy revisions for open question ${stale.questionId}`)
  const liveHold = hold !== null && hold.answer === null
  const task: DispatchTask = {
    ...fields, ...ref(id), schema: "orc.task.v1", revision: 1, created: createdAt,
    parent: parent === null ? null : ref(parent), dependsOn: dependsOn.map(ref),
    state: state.kind === "closed" ? { kind: "closed", outcome: state.closing.outcome, reason: state.closing.reason } : { kind: "waiting" },
    hold: !liveHold ? null : {
      reason: hold.reason, at: heldAt, until, repeat: hold.repeat === true,
      questions: held.map(({ row }) => ({ questionId: row.questionId, questionRevision: row.questionRevision }))
    }
  }
  const closure = state.kind !== "closed" ? null : (() => {
    const { outcome: _outcome, reason: _reason, ...rest } = state.closing
    return { closedAt: state.closedAt, postedAt: state.postedAt, claim: state.claim, ...rest }
  })()
  const holdDetails = hold === null ? null : {
    answer: hold.answer, history: hold.history ?? [],
    ...(!liveHold && { reason: hold.reason, at: hold.at, until: hold.until, repeat: hold.repeat === true }),
    questions: held.map((question) => question.details)
  }
  const { questions: _questions, ...parkedMetadata } = parked ?? {}
  const details: LegacySnapshot["details"][number] = { taskId: id, json: JSON.stringify({
    ...metadata, closure, hold: holdDetails,
    parked: parked === null ? null : { ...parkedMetadata, questions: review.map((question) => question.details) }
  }) }
  return { task, rows, details }
})
