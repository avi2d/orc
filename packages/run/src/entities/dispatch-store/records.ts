import type { Database } from "bun:sqlite"
import { Result, Schema } from "effect"
import { QuestionV1, TaskV1 } from "../../shared/dispatch-contract/index"
import { decodeAll, decodeOne, decoderOf, refuse, requireHome, sqlite, type StoreResult } from "./result"

export type TaskRecord = typeof TaskV1.Type
export type QuestionRecord = typeof QuestionV1.Type
type TaskRef = Pick<TaskRecord, "homeId" | "taskId">
export type QuestionRef = Pick<QuestionRecord, "homeId" | "taskId" | "questionId" | "questionRevision">

type RecordRow = { record: string }

const taskOf = decoderOf(TaskV1)
const questionOf = decoderOf(QuestionV1)
const readTask = decoderOf(Schema.fromJsonString(TaskV1))
const readQuestion = decoderOf(Schema.fromJsonString(QuestionV1))

export interface TaskReads {
  readonly getTask: (ref: TaskRef) => StoreResult<TaskRecord | null>
  readonly listCurrentTasks: () => StoreResult<ReadonlyArray<TaskRecord>>
  readonly listClosedTasks: () => StoreResult<ReadonlyArray<TaskRecord>>
  readonly getQuestion: (ref: QuestionRef) => StoreResult<QuestionRecord | null>
  readonly listOpenQuestions: () => StoreResult<ReadonlyArray<QuestionRecord>>
  readonly listQuestions: (taskId: string) => StoreResult<ReadonlyArray<QuestionRecord>>
}

export interface TaskWrites {
  readonly insertTask: (input: TaskRecord) => StoreResult<void>
  readonly updateTask: (expectedRevision: number, input: TaskRecord) => StoreResult<void>
  readonly insertQuestion: (input: QuestionRecord) => StoreResult<void>
  readonly withdrawQuestion: (ref: QuestionRef, reason: string) => StoreResult<void>
}

export const taskRecords = (db: Database, homeId: string): TaskReads => ({
  getTask: (ref) =>
    Result.gen(function*() {
      yield* requireHome(homeId, ref)
      const row = yield* sqlite(() => db.query<RecordRow, [string]>("SELECT record FROM tasks WHERE task_id = ?").get(ref.taskId))
      return yield* decodeOne(row, readTask)
    }),
  listCurrentTasks: () =>
    Result.flatMap(
      sqlite(() => db.query<RecordRow, []>("SELECT record FROM tasks WHERE status <> 'closed' ORDER BY created, task_id").all()),
      (rows) => decodeAll(rows, readTask)
    ),
  listClosedTasks: () =>
    Result.flatMap(
      sqlite(() => db.query<RecordRow, []>("SELECT record FROM tasks WHERE status = 'closed' ORDER BY created, task_id").all()),
      (rows) => decodeAll(rows, readTask)
    ),
  getQuestion: (ref) =>
    Result.gen(function*() {
      yield* requireHome(homeId, ref)
      const row = yield* sqlite(() =>
        db.query<RecordRow, [string, string, number]>(
          "SELECT record FROM questions WHERE task_id = ? AND question_id = ? AND revision = ?"
        ).get(ref.taskId, ref.questionId, ref.questionRevision)
      )
      return yield* decodeOne(row, readQuestion)
    }),
  listOpenQuestions: () =>
    Result.flatMap(
      sqlite(() => db.query<RecordRow, []>("SELECT record FROM questions WHERE status = 'open' ORDER BY task_id, question_id").all()),
      (rows) => decodeAll(rows, readQuestion)
    ),
  listQuestions: (taskId) =>
    Result.flatMap(
      sqlite(() => db.query<RecordRow, [string]>("SELECT record FROM questions WHERE task_id = ? ORDER BY question_id, revision").all(taskId)),
      (rows) => decodeAll(rows, readQuestion)
    )
})

export const taskWrites = (db: Database, homeId: string, requireTransaction: () => StoreResult<void>): TaskWrites => ({
  insertTask: (input) =>
    Result.gen(function*() {
      yield* requireTransaction()
      const task = yield* taskOf(input)
      yield* requireHome(homeId, task)
      yield* sqlite(() => db.query("INSERT INTO tasks (task_id, record) VALUES (?, ?)").run(task.taskId, JSON.stringify(task)))
    }),
  updateTask: (expectedRevision, input) =>
    Result.gen(function*() {
      yield* requireTransaction()
      const task = yield* taskOf(input)
      yield* requireHome(homeId, task)
      if (task.revision !== expectedRevision + 1) return yield* refuse("Task revision must advance by one")
      const { changes } = yield* sqlite(() =>
        db.query("UPDATE tasks SET record = ? WHERE task_id = ? AND revision = ?")
          .run(JSON.stringify(task), task.taskId, expectedRevision)
      )
      if (changes !== 1) return yield* refuse("Task revision changed: " + task.taskId)
      if (task.state.kind === "closed") {
        const withdrawal = JSON.stringify({ kind: "withdrawn", reason: "Task closed" })
        yield* sqlite(() =>
          db.query("UPDATE questions SET record = json_set(record, '$.state', json(?)) WHERE task_id = ? AND status = 'open'")
            .run(withdrawal, task.taskId)
        )
      }
    }),
  insertQuestion: (input) =>
    Result.gen(function*() {
      yield* requireTransaction()
      const question = yield* questionOf(input)
      yield* requireHome(homeId, question)
      if (question.state.kind === "open") {
        const canOpen = yield* sqlite(() =>
          db.query(`
            SELECT 1 FROM tasks WHERE task_id = ? AND status <> 'closed'
            AND NOT EXISTS (SELECT 1 FROM questions WHERE task_id = ? AND question_id = ? AND revision >= ?)
          `).get(question.taskId, question.taskId, question.questionId, question.questionRevision)
        )
        if (canOpen === null) return yield* refuse("Cannot open question: " + question.questionId)
      }
      yield* sqlite(() =>
        db.query("INSERT INTO questions (task_id, question_id, revision, record) VALUES (?, ?, ?, ?)")
          .run(question.taskId, question.questionId, question.questionRevision, JSON.stringify(question))
      )
    }),
  withdrawQuestion: (ref, reason) =>
    Result.gen(function*() {
      yield* requireTransaction()
      yield* settleQuestion(db, homeId, ref, { kind: "withdrawn", reason })
    })
})

export const settleQuestion = (
  db: Database,
  homeId: string,
  ref: QuestionRef,
  state: Exclude<QuestionRecord["state"], { kind: "open" }>,
  attemptId?: QuestionRecord["attemptId"]
): StoreResult<QuestionRecord> =>
  Result.gen(function*() {
    const question = yield* taskRecords(db, homeId).getQuestion(ref)
    if (question?.state.kind !== "open" || (attemptId !== undefined && question.attemptId !== attemptId)) {
      return yield* refuse("Question is no longer open for this reply: " + ref.questionId)
    }
    const settled = yield* questionOf({ ...question, state })
    yield* sqlite(() =>
      db.query("UPDATE questions SET record = ? WHERE task_id = ? AND question_id = ? AND revision = ?")
        .run(JSON.stringify(settled), ref.taskId, ref.questionId, ref.questionRevision)
    )
    return settled
  })
