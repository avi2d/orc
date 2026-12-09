import { Result } from "effect"
import { holdPassesAt } from "../entities/attention/index"
import { nextHold } from "../entities/backlog/index"
import type { DispatchStore, DispatchTransaction, StoreResult, TaskRecord } from "../entities/dispatch-store/index"
import { holdFor, questionsFor, refuse } from "./dispatch-sqlite-records"
import { insertQuestion, update, waiting } from "./dispatch-sqlite-write"

interface HoldArgs {
  readonly id: string
  readonly reason: string
  readonly until: string | null
  readonly questions: ReadonlyArray<string>
}

type QuestionRef = NonNullable<TaskRecord["hold"]>["questions"][number]

const askHold = (tx: DispatchTransaction, task: TaskRecord, args: HoldArgs, generation: number, at: string): StoreResult<ReadonlyArray<QuestionRef>> =>
  Result.gen(function*() {
    const texts = args.questions.length === 0 ? [args.reason] : args.questions
    const refs: Array<QuestionRef> = []
    for (const [index, text] of texts.entries()) {
      const questionId = args.questions.length === 0 ? "release-hold" : "question-" + (index + 1)
      const question = yield* insertQuestion(tx, task, questionId, generation + 1, text)
      yield* tx.putQuestionDisplay(question, { role: args.questions.length === 0 ? "release" : "held", asked: at, position: index })
      refs.push({ questionId, questionRevision: question.questionRevision })
    }
    return refs
  })

export const holdSqlite = (store: DispatchStore, args: HoldArgs, at: string): StoreResult<string> =>
  update(store, args.id, (tx, task) => Result.gen(function*() {
    const fresh = yield* waiting(task, "is held")
    const view = (yield* tx.taskDisplay(task.taskId)) ?? {}
    const questions = yield* questionsFor(tx, task)
    if (view.parked !== undefined || questions.some(({ display }) => display.role === "parked")) return yield* refuse(args.id + " is parked, so it cannot be held")
    const previous = holdFor(task, view, questions)
    if (fresh.hold !== null && previous !== null) {
      if (args.questions.length > 0 && (previous.questions.length !== args.questions.length || previous.questions.some((q, i) => q.text !== args.questions[i]))) {
        return yield* refuse(args.id + " is already held: " + previous.reason)
      }
      return args.id + " is already held: " + previous.reason + suffix(previous.until, previous.questions.map(({ id }) => id))
    }
    const generation = view.releasedHold === undefined ? view.holdGeneration ?? 0 : (view.holdGeneration ?? 0) + 1
    const refs = yield* askHold(tx, task, args, generation, at)
    yield* tx.updateTask(task.revision, { ...task, revision: task.revision + 1, hold: {
      reason: args.reason, at: Date.parse(at), until: args.until === null ? null : holdPassesAt(args.until), repeat: false, questions: refs
    } })
    const { releasedHold: _release, ...display } = view
    const history = nextHold(previous, { reason: args.reason, at, until: args.until, repeat: false, questions: [], answer: null }).history
    yield* tx.putTaskDisplay(task.taskId, { ...display, holdGeneration: generation, ...(history === undefined ? {} : { holdHistory: history }) })
    return "held " + args.id + ": " + args.reason + suffix(args.until, args.questions.length === 0 ? [] : refs.map(({ questionId }) => questionId))
  }))

const suffix = (until: string | null, ids: ReadonlyArray<string>): string =>
  (until === null ? "" : ", until " + until) + (ids.length === 0 ? "" : ", on " + ids.join(", "))
