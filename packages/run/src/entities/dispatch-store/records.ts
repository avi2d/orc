import type { Database } from "bun:sqlite"
import { Schema } from "effect"
import { QuestionV1, TaskV1 } from "../../shared/dispatch-contract/index"
import { DispatchStoreError } from "./schema"

export type TaskRecord = typeof TaskV1.Type
export type QuestionRecord = typeof QuestionV1.Type
export type TaskRef = Pick<TaskRecord, "homeId" | "taskId">
export type QuestionRef = Pick<QuestionRecord, "homeId" | "taskId" | "questionId" | "questionRevision">

type RecordRow = { record: string }

export const strictFields = { onExcessProperty: "error" } as const
const taskOf = Schema.decodeUnknownSync(TaskV1, strictFields)
const questionOf = Schema.decodeUnknownSync(QuestionV1, strictFields)
const readTask = Schema.decodeUnknownSync(Schema.fromJsonString(TaskV1), strictFields)
const readQuestion = Schema.decodeUnknownSync(Schema.fromJsonString(QuestionV1), strictFields)

export const requireHome = (homeId: string, ref: { readonly homeId: string }): void => {
  if (ref.homeId !== homeId) throw new DispatchStoreError({ message: "Record belongs to another dispatcher home" })
}

export const taskRecords = (db: Database, homeId: string) => ({
  getTask: (ref: TaskRef): TaskRecord | null => {
    requireHome(homeId, ref)
    const row = db.query<RecordRow, [string]>("SELECT record FROM tasks WHERE task_id = ?").get(ref.taskId)
    return row === null ? null : readTask(row.record)
  },
  listCurrentTasks: (): ReadonlyArray<TaskRecord> =>
    db.query<RecordRow, []>("SELECT record FROM tasks WHERE status <> 'closed' ORDER BY created, task_id")
      .all().map(({ record }) => readTask(record)),
  listClosedTasks: (): ReadonlyArray<TaskRecord> =>
    db.query<RecordRow, []>("SELECT record FROM tasks WHERE status = 'closed' ORDER BY created, task_id")
      .all().map(({ record }) => readTask(record)),
  getQuestion: (ref: QuestionRef): QuestionRecord | null => {
    requireHome(homeId, ref)
    const row = db.query<RecordRow, [string, string, number]>(
      "SELECT record FROM questions WHERE task_id = ? AND question_id = ? AND revision = ?"
    ).get(ref.taskId, ref.questionId, ref.questionRevision)
    return row === null ? null : readQuestion(row.record)
  },
  listOpenQuestions: (): ReadonlyArray<QuestionRecord> =>
    db.query<RecordRow, []>("SELECT record FROM questions WHERE status = 'open' ORDER BY task_id, question_id")
      .all().map(({ record }) => readQuestion(record))
})

export const taskWrites = (db: Database, homeId: string, requireTransaction: () => void) => ({
  insertTask: (input: TaskRecord): void => {
    requireTransaction()
    const task = taskOf(input)
    requireHome(homeId, task)
    db.query("INSERT INTO tasks (task_id, record) VALUES (?, ?)").run(task.taskId, JSON.stringify(task))
  },
  updateTask: (expectedRevision: number, input: TaskRecord): void => {
    requireTransaction()
    const task = taskOf(input)
    requireHome(homeId, task)
    if (task.revision !== expectedRevision + 1) {
      throw new DispatchStoreError({ message: "Task revision must advance by one" })
    }
    const { changes } = db.query("UPDATE tasks SET record = ? WHERE task_id = ? AND revision = ?")
      .run(JSON.stringify(task), task.taskId, expectedRevision)
    if (changes !== 1) throw new DispatchStoreError({ message: "Task revision changed: " + task.taskId })
    if (task.state.kind === "closed") {
      const withdrawal = JSON.stringify({ kind: "withdrawn", reason: "Task closed" })
      db.query("UPDATE questions SET record = json_set(record, '$.state', json(?)) WHERE task_id = ? AND status = 'open'")
        .run(withdrawal, task.taskId)
    }
  },
  insertQuestion: (input: QuestionRecord): void => {
    requireTransaction()
    const question = questionOf(input)
    requireHome(homeId, question)
    if (question.state.kind === "open") {
      const canOpen = db.query(`
        SELECT 1 FROM tasks WHERE task_id = ? AND status <> 'closed'
        AND NOT EXISTS (SELECT 1 FROM questions WHERE task_id = ? AND question_id = ? AND revision >= ?)
      `).get(question.taskId, question.taskId, question.questionId, question.questionRevision)
      if (canOpen === null) throw new DispatchStoreError({ message: "Cannot open question: " + question.questionId })
    }
    db.query("INSERT INTO questions (task_id, question_id, revision, record) VALUES (?, ?, ?, ?)")
      .run(question.taskId, question.questionId, question.questionRevision, JSON.stringify(question))
  },
  withdrawQuestion: (ref: QuestionRef, reason: string): void => {
    requireTransaction()
    settleQuestion(db, homeId, ref, { kind: "withdrawn", reason })
  }
})

export const settleQuestion = (
  db: Database,
  homeId: string,
  ref: QuestionRef,
  state: Exclude<QuestionRecord["state"], { kind: "open" }>,
  attemptId?: QuestionRecord["attemptId"]
): QuestionRecord => {
  const question = taskRecords(db, homeId).getQuestion(ref)
  if (question?.state.kind !== "open" || (attemptId !== undefined && question.attemptId !== attemptId)) {
    throw new DispatchStoreError({ message: "Question is no longer open for this reply: " + ref.questionId })
  }
  const settled = questionOf({ ...question, state })
  db.query("UPDATE questions SET record = ? WHERE task_id = ? AND question_id = ? AND revision = ?")
    .run(JSON.stringify(settled), ref.taskId, ref.questionId, ref.questionRevision)
  return settled
}
