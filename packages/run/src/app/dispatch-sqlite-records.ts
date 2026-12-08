import { Result } from "effect"
import { type Hold, type ParkedQuestion, type TaskRecord as BoardTask, landedClosing, taskBranch } from "../entities/backlog/index"
import { DispatchStoreError, type DispatchStore, type QuestionDisplay, type QuestionRecord, type StoreResult, type TaskDisplay, type TaskRecord } from "../entities/dispatch-store/index"
import type { DecisionAnswer } from "../shared/lib/index"

export const refuse = (message: string): StoreResult<never> => Result.fail(new DispatchStoreError({ message }))
const iso = (ms: number): string => new Date(ms).toISOString()
const untilDay = (passesAt: number): string => {
  const day = new Date(passesAt)
  day.setDate(day.getDate() - 1)
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, "0")).join("-")
}
export const taskRef = (homeId: string, taskId: string): Pick<TaskRecord, "homeId" | "taskId"> => ({ homeId, taskId })

export const taskById = (store: DispatchStore, id: string): StoreResult<TaskRecord> =>
  Result.flatMap(store.getTask(taskRef(store.homeId, id)), (task) => task === null ? refuse("the backlog holds no " + id) : Result.succeed(task))

export const tasksInOrder = (store: Pick<DispatchStore, "listCurrentTasks" | "listClosedTasks">): StoreResult<ReadonlyArray<TaskRecord>> =>
  Result.gen(function*() {
    const tasks = [...yield* store.listCurrentTasks(), ...yield* store.listClosedTasks()]
    return tasks.sort((a, b) => a.created - b.created || a.taskId.localeCompare(b.taskId, "en", { numeric: true }))
  })

export interface DisplayedQuestion {
  readonly record: QuestionRecord
  readonly display: QuestionDisplay
}

export const questionsFor = (store: Pick<DispatchStore, "listQuestions" | "questionDisplay">, task: TaskRecord): StoreResult<ReadonlyArray<DisplayedQuestion>> =>
  Result.gen(function*() {
    const questions = yield* store.listQuestions(task.taskId)
    const latest = new Map<string, DisplayedQuestion>()
    for (const record of questions) {
      const display = yield* store.questionDisplay(record)
      const role = task.hold?.questions.some((ref) => ref.questionId === record.questionId && ref.questionRevision === record.questionRevision)
        ? "held" : "parked"
      latest.set(record.questionId, { record, display: display ?? { role, asked: iso(task.created) } })
    }
    return [...latest.values()].sort((a, b) => (a.display.position ?? 0) - (b.display.position ?? 0))
  })

export const answerOf = ({ record, display }: DisplayedQuestion): typeof DecisionAnswer.Type | null => record.state.kind === "answered"
  ? { words: record.state.words, at: display.answer?.at ?? display.asked, decider: display.answer?.decider ?? "owner" as const }
  : null

const parkedAnswer = (display: QuestionDisplay, answer: typeof DecisionAnswer.Type | null): ParkedQuestion["answer"] => {
  const relayedTo = display.relayedTo ?? null
  return answer === null ? null : answer.decider === "agent" ? { ...answer, relayedTo, by: display.askedBack ? "asked-back" : "decider" } : {
    ...answer, relayedTo, ...(display.correctionQueued ? { correctionQueued: true } : {}),
    ...(display.overturned === undefined ? {} : { overturned: { ...display.overturned, relayedTo: null, by: "decider" } })
  }
}

export const parkedQuestion = (question: DisplayedQuestion): ParkedQuestion => {
  const { record, display } = question
  return {
    id: record.questionId, text: record.text, asked: display.asked, blocks: display.blocks ?? true,
    ...(display.subject === undefined ? {} : { subject: display.subject }),
    ...(display.options === undefined ? {} : { options: display.options }),
    ...(display.recommendation === undefined ? {} : { recommendation: display.recommendation }),
    ...(display.asks === undefined ? {} : { asks: display.asks }),
    ...(display.owner === "user" ? { owner: "user" } : {}),
    answer: parkedAnswer(display, answerOf(question))
  }
}

const parkedFor = (task: TaskRecord, view: TaskDisplay, questions: ReadonlyArray<DisplayedQuestion>): BoardTask["parked"] => {
  const parked = questions.filter(({ record, display }) => display.role === "parked" && record.state.kind !== "withdrawn")
  if (parked.length === 0 && view.parked === undefined) return null
  if (parked.length === 0 && task.state.kind === "closed") return null
  return { ...(view.parked ?? { branch: taskBranch(task.taskId) }), questions: parked.map(parkedQuestion) }
}

export const currentHoldQuestions = (view: TaskDisplay, questions: ReadonlyArray<DisplayedQuestion>): ReadonlyArray<DisplayedQuestion> =>
  questions.filter(({ record, display }) => (display.role === "held" || display.role === "release") &&
    record.state.kind !== "withdrawn" && (view.holdGeneration === undefined || record.questionRevision === view.holdGeneration + 1))

export const holdFor = (task: TaskRecord, view: TaskDisplay, questions: ReadonlyArray<DisplayedQuestion>): Hold | null => {
  const kept = currentHoldQuestions(view, questions)
  const asked = kept.filter(({ display }) => display.role === "held").map((question) => ({
    id: question.record.questionId, text: question.record.text, answer: answerOf(question)
  }))
  const last = kept.map(answerOf).filter((answer) => answer !== null).sort((a, b) => a.at.localeCompare(b.at)).at(-1)
  const released = last === undefined ? null : asked.length === 0 ? last : { ...last, words: asked.map((q) => q.text + ": " + (q.answer?.words ?? "")).join("\n") }
  const { hold } = task
  const meta = hold === null ? view.releasedHold : {
    reason: hold.reason, until: hold.until === null ? null : untilDay(hold.until),
    at: hold.at === null ? null : iso(hold.at), repeat: hold.repeat
  }
  if (meta === undefined) return null
  return {
    reason: meta.reason, until: meta.until, at: meta.at, questions: asked,
    answer: hold === null ? released : null, ...(meta.repeat ? { repeat: true } : {}),
    ...(view.holdHistory === undefined ? {} : { history: view.holdHistory })
  }
}

const closedState = (task: TaskRecord & { readonly state: Extract<TaskRecord["state"], { kind: "closed" }> }, view: TaskDisplay, questions: ReadonlyArray<DisplayedQuestion>): StoreResult<BoardTask["state"]> => {
  const { state } = task
  const closed = { kind: "closed" as const, closedAt: view.closedAt ?? iso(task.created), postedAt: view.postedAt ?? null }
  const { outcome, reason } = state
  if (outcome === "dropped") return Result.succeed({ ...closed, claim: null, closing: { outcome, reason } })
  const decision = questions.find(({ display }) => display.role === "decision")
  const answer = decision === undefined ? null : answerOf(decision)
  if (outcome === "done" && answer !== null) return Result.succeed({ ...closed, claim: null, closing: { outcome, reason: "answered", answer } })
  if (outcome === "done" && view.landedIn !== undefined) return Result.succeed({ ...closed, claim: null, closing: landedClosing(view.landedIn) })
  const { claim, started } = view
  if (claim === undefined) return refuse("Missing claim for " + task.taskId)
  if (outcome === "start-failed") return Result.succeed({ ...closed, claim, closing: { outcome, reason } })
  if (started === undefined) return refuse("Missing start details for " + task.taskId)
  return Result.succeed({ ...closed, claim, closing: { outcome, reason, started, pr: view.pr ?? null, report: view.report ?? null } })
}

export const boardTask = (task: TaskRecord, view: TaskDisplay, questions: ReadonlyArray<DisplayedQuestion>): StoreResult<BoardTask> =>
  Result.gen(function*() {
    const state = task.state.kind === "closed" ? yield* closedState({ ...task, state: task.state }, view, questions)
      : task.state.kind === "waiting" ? { kind: "new" as const }
      : view.started !== undefined && view.claim !== undefined ? { kind: "started" as const, claim: view.claim, started: view.started }
      : { kind: "taken" as const, claim: view.claim ?? null }
    return {
      spec: {
        id: task.taskId, project: task.project, kind: task.kind, title: task.title, body: task.body,
        machine: task.machine, internal: task.internal, parent: task.parent?.taskId ?? null, split: task.split,
        created: iso(task.created), dependsOn: task.dependsOn.map(({ taskId }) => taskId), priority: task.priority
      },
      state, hold: holdFor(task, view, questions), parked: parkedFor(task, view, questions),
      ...(view.retry === undefined ? {} : { retry: view.retry }), ...(view.merge === undefined ? {} : { merge: view.merge }),
      ...(view.rebase === undefined ? {} : { rebase: view.rebase }), ...(view.ciReruns === undefined ? {} : { ciReruns: view.ciReruns }),
      ...(view.ciSentBack === undefined ? {} : { ciSentBack: view.ciSentBack }), ...(view.priorPr === undefined ? {} : { priorPr: view.priorPr })
    }
  })
