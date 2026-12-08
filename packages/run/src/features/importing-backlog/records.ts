import { Result, Schema } from "effect"
import { holdPassesAt } from "../../entities/attention/index"
import { BacklogError, choicesOf, type HoldQuestion, isDeciderAnswer, type ParkedQuestion, type TaskRecord } from "../../entities/backlog/index"
import { type LegacySnapshot, QuestionDisplay, type QuestionRecord, TaskDisplay, type TaskRecord as DispatchTask } from "../../entities/dispatch-store/index"

type Question = HoldQuestion | ParkedQuestion
type Displayed = LegacySnapshot["questionDisplays"][number]
type Seeded = { readonly question: Question; readonly display: object }

const failure = (detail: string) => Result.fail(new BacklogError({ detail }))

const displayOf = <A>(schema: Schema.ConstraintDecoder<A>, id: string) => {
  const decode = Schema.decodeUnknownResult(schema)
  return (value: object) => Result.mapError(decode(value), (error) => new BacklogError({ detail: `${id} has legacy details the store cannot hold: ${error.message}` }))
}

const answerDisplay = (answer: Question["answer"]) =>
  answer === null ? {} : { answer: { at: answer.at, decider: answer.decider } }

const parkedDisplay = (question: ParkedQuestion, position: number) => {
  const { answer } = question
  const decider = answer !== null && isDeciderAnswer(answer)
  const owner = answer === null || isDeciderAnswer(answer) ? null : answer
  return {
    role: "parked", asked: question.asked, blocks: question.blocks, position, ...choicesOf(question),
    ...(question.owner === "user" ? { owner: "user" } : {}), ...answerDisplay(answer),
    ...(decider && answer.by === "asked-back" ? { askedBack: true } : {}),
    ...(answer === null || answer.relayedTo === null ? {} : { relayedTo: answer.relayedTo }),
    ...(owner?.correctionQueued === true ? { correctionQueued: true } : {}),
    ...(owner?.overturned === undefined ? {} : { overturned: { words: owner.overturned.words, at: owner.overturned.at, decider: owner.overturned.decider } })
  }
}

const questionRows = (record: TaskRecord, homeId: string) => {
  const revisions = new Map<string, number>()
  const add = ({ question, display }: Seeded, live: boolean) => {
    const { id, text, answer } = question
    const revision = (revisions.get(id) ?? 0) + 1
    revisions.set(id, revision)
    const row: QuestionRecord = {
      schema: "orc.question.v1", homeId, taskId: record.spec.id, attemptId: null,
      questionId: id, questionRevision: revision, text,
      state: answer !== null ? { kind: "answered", words: answer.words }
        : live ? { kind: "open" } : { kind: "withdrawn", reason: "Legacy task or hold closed" }
    }
    return { row, display }
  }
  const { hold, parked, state, spec } = record
  const live = state.kind !== "closed"
  const asked = hold?.at ?? spec.created
  const heldQuestions: ReadonlyArray<Seeded> = hold === null ? []
    : hold.questions.length === 0 ? [{ question: { id: "release-hold", text: hold.reason, answer: hold.answer }, display: { role: "release", asked, position: 0, ...answerDisplay(hold.answer) } }]
    : hold.questions.map((question, position) => ({ question, display: { role: "held", asked, position, ...answerDisplay(question.answer) } }))
  const held = heldQuestions.map((seeded) => add(seeded, live && hold?.answer === null))
  const review = parked?.questions.map((question, position) => add({ question, display: parkedDisplay(question, position) }, live)) ?? []
  const decision = state.kind === "closed" && "answer" in state.closing
    ? [add({ question: { id: "decision", text: spec.title, answer: state.closing.answer }, display: { role: "decision", asked: state.closing.answer.at, ...answerDisplay(state.closing.answer) } }, false)]
    : []
  const all = [...held, ...review, ...decision]
  return { held, rows: all.map(({ row }) => row), raw: all }
}

const closedView = (state: TaskRecord["state"]) => {
  if (state.kind !== "closed") return {}
  const { closing } = state
  return {
    closedAt: state.closedAt, ...(state.postedAt === null ? {} : { postedAt: state.postedAt }),
    ...(state.claim === null ? {} : { claim: state.claim }),
    ...("landedIn" in closing ? { landedIn: closing.landedIn } : {}),
    ...("started" in closing ? {
      started: closing.started, ...(closing.pr === null ? {} : { pr: closing.pr }), ...(closing.report === null ? {} : { report: closing.report })
    } : {})
  }
}

const parkedView = (parked: TaskRecord["parked"]) => parked === null ? {} : { parked: {
  branch: parked.branch, ...(parked.origin === undefined ? {} : { origin: parked.origin }),
  ...(parked.at === undefined ? {} : { at: parked.at }), ...(parked.sentBackAt === undefined ? {} : { sentBackAt: parked.sentBackAt })
} }

const holdView = (hold: TaskRecord["hold"], liveHold: boolean) => ({
  ...(hold?.history === undefined ? {} : { holdHistory: hold.history }),
  ...(hold === null || liveHold ? {} : { releasedHold: { reason: hold.reason, at: hold.at, until: hold.until, repeat: hold.repeat === true } })
})

const metadataView = ({ ciReruns, merge, retry, rebase, ciSentBack, priorPr }: TaskRecord) => ({
  ...(merge === undefined ? {} : { merge }), ...(retry === undefined ? {} : { retry }), ...(rebase === undefined ? {} : { rebase }),
  ...(ciReruns === undefined ? {} : { ciReruns }), ...(ciSentBack === undefined ? {} : { ciSentBack }), ...(priorPr === undefined ? {} : { priorPr })
})

const taskView = (record: TaskRecord, liveHold: boolean) => ({
  ...closedView(record.state), ...parkedView(record.parked), ...holdView(record.hold, liveHold), ...metadataView(record)
})

const time = (value: string | null) => value === null ? null
  : /^\d{4}-\d{2}-\d{2}$|(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? Date.parse(value) : NaN

export const convertTask = (record: TaskRecord, homeId: string): Result.Result<
  { task: DispatchTask; rows: Array<QuestionRecord>; displays: Array<Displayed>; display: LegacySnapshot["taskDisplays"][number] }, BacklogError
> => Result.gen(function*() {
  const { spec, state, hold } = record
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
  const { held, rows, raw } = questionRows(record, homeId)
  const question = displayOf(QuestionDisplay, id)
  const displays = yield* Result.all(raw.map(({ row, display }) => Result.map(question(display), (decoded): Displayed => ({ ref: row, display: decoded }))))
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
  const display = yield* displayOf(TaskDisplay, id)(taskView(record, liveHold))
  return { task, rows, displays, display: { taskId: id, display } }
})
