import { Result } from "effect"
import { type AttentionSnapshot, type OpenItem, overdueWait, staleItemReason, storedQuestionItem, taskItemKinds } from "../entities/attention/index"
import type { TaskRecord } from "../entities/backlog/index"
import type { DispatchStore, DispatchTransaction, StoreResult } from "../entities/dispatch-store/index"
import { answerOf, type DisplayedQuestion, boardTask, parkedQuestion, questionsFor, refuse, taskRef, tasksInOrder } from "./dispatch-sqlite-records"

const fromQuestion = (id: string, question: DisplayedQuestion): ReadonlyArray<OpenItem> => {
  const { record, display } = question
  if (display.role !== "parked" || record.state.kind === "withdrawn") return []
  const item = storedQuestionItem(id, parkedQuestion(question))
  const answer = answerOf(question)
  return [{
    id: item.id,
    item: {
      ...item.asked, owner: display.owner ?? item.asked.owner,
      ...(display.decision === undefined ? {} : { decision: display.decision }),
      state: answer === null || display.askedBack ? { kind: "open" } : {
        kind: "closed", answer, ...(display.overturned === undefined ? {} : { overturned: display.overturned })
      }
    }
  }]
}

const visible = ({ item }: OpenItem, task: TaskRecord | undefined): boolean => {
  if (task === undefined) return !taskItemKinds.has(item.kind)
  if (task.state.kind === "closed") {
    const independent = item.kind === "pr-closed" || item.kind === "check-red" || item.kind === "pr-ready"
    return independent && staleItemReason(item, task, false) === null
  }
  return item.kind !== "overdue-wait" || task.hold?.answer === null
}

const sortItems = (items: Array<OpenItem>): ReadonlyArray<OpenItem> =>
  items.sort((a, b) => Date.parse(a.item.asked) - Date.parse(b.item.asked) || a.id.localeCompare(b.id))

export const sqliteSnapshot = (tx: DispatchTransaction, at: string): StoreResult<{ readonly tasks: ReadonlyArray<TaskRecord>; readonly inbox: AttentionSnapshot }> =>
  Result.gen(function*() {
    const tasks: Array<TaskRecord> = []
    const derived: Array<OpenItem> = []
    for (const record of yield* tasksInOrder(tx)) {
      const display = (yield* tx.taskDisplay(record.taskId)) ?? {}
      if (display.removedFromPlan) continue
      const questions = yield* questionsFor(tx, record)
      const task = yield* boardTask(record, display, questions)
      tasks.push(task)
      if (record.state.kind === "closed") continue
      derived.push(...questions.flatMap((question) => fromQuestion(record.taskId, question)))
      const wait = overdueWait(task, at)
      if (wait?.asked !== null && wait?.asked !== undefined) derived.push({
        id: wait.id,
        item: { ...wait.asked, state: wait.answer === null ? { kind: "open" } : { kind: "closed", answer: wait.answer } }
      })
    }
    const entries = new Map((yield* tx.listInboxItems()).map(({ id, item }) => [id, { id, item }]))
    for (const entry of derived) entries.set(entry.id, entry)
    const byId = new Map(tasks.map((task) => [task.spec.id, task]))
    return {
      tasks, inbox: {
        open: sortItems([...entries.values()].filter((entry) => entry.item.state.kind === "open" && visible(entry, byId.get(entry.item.task)))),
        decided: sortItems([...entries.values()].filter(({ item }) => item.state.kind === "closed" && byId.get(item.task)?.state.kind !== "closed"))
      }
    }
  })

export const answerInbox = (store: DispatchStore, id: string, words: string, at: string): StoreResult<string> =>
  Result.gen(function*() {
    const expected = yield* store.getInboxItem(id)
    return yield* store.transaction((tx) => Result.gen(function*() {
      const fresh = yield* tx.getInboxItem(id)
      if (fresh?.revision !== expected?.revision) return yield* refuse("Inbox item changed: " + id)
      if (fresh === null) {
        const { inbox } = yield* sqliteSnapshot(tx, at)
        const derived = inbox.open.find((entry) => entry.id === id)
        return yield* refuse(derived === undefined ? id + " is no longer open" :
          id + " closes when its task hold or question is answered, so run orc backlog answer " + derived.item.task)
      }
      const { item } = fresh
      const task = yield* tx.getTask(taskRef(store.homeId, item.task))
      const projected = task === null ? undefined : yield* boardTask(task, (yield* tx.taskDisplay(item.task)) ?? {}, yield* questionsFor(tx, task))
      if (!visible(fresh, projected)) return yield* refuse(id + " is no longer open")
      if (taskItemKinds.has(item.kind)) return yield* refuse(id + " closes when its task hold or question is answered, so run orc backlog answer " + item.task)
      if (item.state.kind === "closed" && item.state.answer.words === words) return "answered " + id
      if (item.state.kind !== "open") return yield* refuse(id + " is no longer open")
      yield* tx.writeInboxItem(id, fresh.revision, { ...item, state: { kind: "closed", answer: { words, at, decider: "owner" } } })
      return "answered " + id
    }))
  })
