import { Result } from "effect"
import { taskBranch } from "../entities/backlog/index"
import type { DispatchStore, DispatchTransaction, StoreResult, TaskDisplay, TaskRecord } from "../entities/dispatch-store/index"
import { type ExpectedDecision, parkedReplacement } from "../entities/parked-runs/index"
import type { CommandV1 } from "../shared/dispatch-contract/index"
import { answerQuestion } from "../shared/dispatch-rules/index"
import { answerOf, boardTask, currentHoldQuestions, type DisplayedQuestion, holdFor, parkedQuestion, questionsFor, refuse } from "./dispatch-sqlite-records"
import { commitClose, insertQuestion, update } from "./dispatch-sqlite-write"

type AnswerCommand = Extract<typeof CommandV1.Type, { readonly kind: "answer-question" }>

interface Reply {
  readonly target: DisplayedQuestion
  readonly words: string
  readonly remaining: ReadonlyArray<string>
}

const candidatesFor = (task: TaskRecord, view: TaskDisplay, questions: ReadonlyArray<DisplayedQuestion>, name: string, expected: ExpectedDecision | undefined): ReadonlyArray<DisplayedQuestion> => {
  if (task.kind === "decision") return questions.filter(({ display }) => display.role === "decision")
  const parked = questions.filter(({ display }) => display.role === "parked")
  const category = expected?.kind ??
    (parked.some(({ record }) => record.questionId === name) || (task.hold === null && parked.length > 0) ? "parked" : "held")
  return category === "held" ? currentHoldQuestions(view, questions) : parked
}

const selectReply = (task: TaskRecord, view: TaskDisplay, questions: ReadonlyArray<DisplayedQuestion>, words: string, expected: ExpectedDecision | undefined): StoreResult<Reply> => {
  const split = words.indexOf("=")
  const name = split === -1 ? "" : words.slice(0, split)
  if (expected?.kind === "held" && expected.generation !== (view.holdHistory?.length ?? 0)) return refuse(task.taskId + " was reheld while orc read it, so run the command again")
  const candidates = candidatesFor(task, view, questions, name, expected)
  const direct = candidates.find(({ display }) => display.role === "release" || display.role === "decision")
  const target = direct ?? candidates.find(({ record }) => record.questionId === name)
  const text = direct === undefined ? words.slice(split + 1) : words
  if (target === undefined || text.trim() === "") {
    return refuse(task.state.kind === "closed" ? task.taskId + " is closed" : task.taskId + " has no matching question; answer a named question as <question-id>=<text>")
  }
  return Result.succeed({ target, words: text, remaining: candidates.filter(({ record }) => record !== target.record && record.state.kind === "open").map(({ record }) => record.questionId) })
}

const replyText = (task: TaskRecord, view: TaskDisplay, reply: Reply): string => {
  const { taskId } = task
  switch (reply.target.display.role) {
    case "decision": return "answered " + taskId + " and closed it done, so the tasks that wait on it may start"
    case "release": return "answered " + taskId + ", so the beat may start it"
    case "held": return "answered " + reply.target.record.questionId + " on " + taskId + (reply.remaining.length === 0
      ? ", so the beat may start it" : ", and it stays held for " + reply.remaining.join(", "))
    case "parked": return "answered " + reply.target.record.questionId + " on " + taskId + (reply.target.record.attemptId !== null
      ? ", queued for the executor"
      : task.state.kind === "assigned" ? ", so the next beat hands it to the run waiting on " + (view.parked?.branch ?? taskBranch(taskId))
      : reply.remaining.length === 0 ? ", so the beat resumes it on " + (view.parked?.branch ?? taskBranch(taskId))
      : ", and it stays parked for " + reply.remaining.join(", "))
  }
}

const replacement = (tx: DispatchTransaction, task: TaskRecord, view: TaskDisplay, questions: ReadonlyArray<DisplayedQuestion>, reply: Reply, expected: string | undefined): StoreResult<Reply> =>
  Result.gen(function*() {
    const old = answerOf(reply.target)
    const replaceable = reply.target.display.role === "parked" && old?.decider === "agent"
    if (expected !== undefined) {
      const projected = yield* boardTask(task, view, questions)
      if (!replaceable || parkedReplacement(projected, parkedQuestion(reply.target))?.revision !== expected) return yield* refuse(task.taskId + ": the parked question or answer changed")
    }
    if (!replaceable || task.state.kind === "closed") return reply
    const before = reply.target.record
    const record = yield* insertQuestion(tx, task, before.questionId, before.questionRevision + 1, before.text)
    const { askedBack: _askedBack, ...display } = reply.target.display
    return { ...reply, target: { record, display: { ...display, overturned: old } } }
  })

const commandOf = (reply: Reply): AnswerCommand => {
  const { homeId, taskId, attemptId, questionId, questionRevision } = reply.target.record
  return {
    kind: "answer-question", questionId, questionRevision, words: reply.words,
    key: { schema: "orc.command-key.v1", homeId, taskId, attemptId, action: "answer:" + JSON.stringify([questionId, questionRevision]) }
  }
}

const applyReply = (tx: DispatchTransaction, task: TaskRecord, view: TaskDisplay, reply: Reply, at: string): StoreResult<string> =>
  Result.gen(function*() {
    const command = commandOf(reply)
    const before = reply.target.record
    const stored = yield* tx.getCommand(command.key)
    const receipt = stored?.command.kind === "answer-question" && before.state.kind === "answered"
      ? { action: stored.command.key.action, question: { ...before, state: before.state } } : null
    const result = answerQuestion(task, task.revision, before, command, receipt)
    if (result.kind === "refused") return yield* refuse(task.taskId + " cannot accept that answer: " + result.reason)
    if (result.kind === "replayed") return replyText(task, view, reply)
    yield* tx.acceptAnswer(command, result.delivery === null ? "local" : "adapter")
    yield* tx.putQuestionDisplay(before, { ...reply.target.display, answer: { at, decider: "owner" } })
    if (task.kind === "decision") {
      yield* commitClose(tx, task, { outcome: "done", reason: "answered" }, { ...view, closedAt: at })
    } else {
      yield* tx.updateTask(task.revision, { ...result.task, revision: task.revision + 1 })
      if (task.hold !== null && result.task.hold === null) {
        const hold = holdFor(task, view, [])
        if (hold !== null) yield* tx.putTaskDisplay(task.taskId, { ...view, releasedHold: { reason: hold.reason, at: hold.at, until: hold.until, repeat: hold.repeat ?? false } })
      }
    }
    return replyText(task, view, reply)
  })

export const answerSqlite = (store: DispatchStore, id: string, words: string, at: string, expected?: ExpectedDecision): StoreResult<string> =>
  update(store, id, (tx, task) => Result.gen(function*() {
    const view = (yield* tx.taskDisplay(id)) ?? {}
    let questions = yield* questionsFor(tx, task)
    if (task.state.kind === "waiting" && task.kind === "decision" && !questions.some(({ display }) => display.role === "decision")) {
      const record = yield* insertQuestion(tx, task, "decision", 1, task.title)
      questions = [...questions, { record, display: { role: "decision", asked: at } }]
    }
    const reply = yield* selectReply(task, view, questions, words, expected)
    const target = reply.target.record
    const sameAnswer = target.state.kind === "answered" && target.state.words === reply.words &&
      (yield* tx.getCommand(commandOf(reply).key)) !== null
    const current = sameAnswer ? reply : yield* replacement(tx, task, view, questions, reply, expected?.kind === "parked" ? expected.revision : undefined)
    return yield* applyReply(tx, task, view, current, at)
  }))
