import type { Database } from "bun:sqlite"
import { Result, Schema } from "effect"
import { AttentionItem } from "../attention/index"
import { QuestionDisplay, TaskDisplay } from "./cli-schema"
import type { QuestionRef } from "./records"
import { decodeOne, decoderOf, refuse, requireHome, sqlite, type StoreResult } from "./result"

export type { QuestionDisplay, TaskDisplay } from "./cli-schema"
export interface InboxRecord {
  readonly id: string
  readonly revision: number
  readonly item: AttentionItem
}

export interface CliReads {
  readonly taskDisplay: (id: string) => StoreResult<TaskDisplay | null>
  readonly questionDisplay: (ref: QuestionRef) => StoreResult<QuestionDisplay | null>
  readonly getInboxItem: (id: string) => StoreResult<InboxRecord | null>
  readonly listInboxItems: () => StoreResult<ReadonlyArray<InboxRecord>>
  readonly nextTaskNumber: (project: string) => StoreResult<number | null>
}

export interface CliWrites {
  readonly putTaskDisplay: (id: string, input: TaskDisplay) => StoreResult<void>
  readonly putQuestionDisplay: (ref: QuestionRef, input: QuestionDisplay) => StoreResult<void>
  readonly writeInboxItem: (id: string, expectedRevision: number | null, input: AttentionItem) => StoreResult<void>
  readonly putNextTaskNumber: (project: string, next: number) => StoreResult<void>
}

type Row = { record: string }
type InboxRow = Row & { item_id: string; revision: number }
const taskOf = decoderOf(TaskDisplay)
const questionOf = decoderOf(QuestionDisplay)
const itemOf = decoderOf(AttentionItem)
const readTask = decoderOf(Schema.fromJsonString(TaskDisplay))
const readQuestion = decoderOf(Schema.fromJsonString(QuestionDisplay))
const readItem = decoderOf(Schema.fromJsonString(AttentionItem))
const inboxEntry = (row: InboxRow): StoreResult<InboxRecord> =>
  Result.map(readItem(row.record), (item) => ({ item, id: row.item_id, revision: row.revision }))

export const cliRecords = (db: Database, homeId: string): CliReads => ({
  taskDisplay: (id: string) => Result.flatMap(
    sqlite(() => db.query<Row, [string]>("SELECT record FROM task_display WHERE task_id = ?").get(id)),
    (row) => decodeOne(row, readTask)
  ),
  questionDisplay: (ref: QuestionRef) => Result.gen(function*() {
    yield* requireHome(homeId, ref)
    const row = yield* sqlite(() => db.query<Row, [string, string, number]>(
      "SELECT record FROM question_display WHERE task_id = ? AND question_id = ? AND revision = ?"
    ).get(ref.taskId, ref.questionId, ref.questionRevision))
    return yield* decodeOne(row, readQuestion)
  }),
  getInboxItem: (id: string) => Result.flatMap(
    sqlite(() => db.query<InboxRow, [string]>("SELECT * FROM inbox_items WHERE item_id = ?").get(id)),
    (row) => row === null ? Result.succeed(null) : inboxEntry(row)
  ),
  listInboxItems: () => Result.flatMap(
    sqlite(() => db.query<InboxRow, []>("SELECT * FROM inbox_items").all()),
    (rows) => Result.all(rows.map(inboxEntry))
  ),
  nextTaskNumber: (project: string) => Result.map(
    sqlite(() => db.query<{ next_number: number }, [string]>("SELECT next_number FROM project_task_numbers WHERE project = ?").get(project)),
    (row) => row?.next_number ?? null
  )
})

export const cliWrites = (db: Database, homeId: string, requireTransaction: () => StoreResult<void>): CliWrites => ({
  putTaskDisplay: (id: string, input: TaskDisplay) => Result.gen(function*() {
    yield* requireTransaction()
    const display = yield* taskOf(input)
    yield* sqlite(() => db.query(`INSERT INTO task_display VALUES (?, ?)
      ON CONFLICT (task_id) DO UPDATE SET record = excluded.record`).run(id, JSON.stringify(display)))
  }),
  putQuestionDisplay: (ref: QuestionRef, input: QuestionDisplay) => Result.gen(function*() {
    yield* requireTransaction()
    yield* requireHome(homeId, ref)
    const display = yield* questionOf(input)
    yield* sqlite(() => db.query(`INSERT INTO question_display VALUES (?, ?, ?, ?)
      ON CONFLICT (task_id, question_id, revision) DO UPDATE SET record = excluded.record`)
      .run(ref.taskId, ref.questionId, ref.questionRevision, JSON.stringify(display)))
  }),
  writeInboxItem: (id: string, expectedRevision: number | null, input: AttentionItem) => Result.gen(function*() {
    yield* requireTransaction()
    const record = JSON.stringify(yield* itemOf(input))
    const { changes } = yield* sqlite(() => expectedRevision === null
      ? db.query("INSERT INTO inbox_items VALUES (?, 1, ?) ON CONFLICT DO NOTHING").run(id, record)
      : db.query("UPDATE inbox_items SET revision = revision + 1, record = ? WHERE item_id = ? AND revision = ?")
        .run(record, id, expectedRevision))
    if (changes !== 1) return yield* refuse("Inbox item changed: " + id)
  }),
  putNextTaskNumber: (project: string, next: number) => Result.gen(function*() {
    yield* requireTransaction()
    yield* sqlite(() => db.query(`INSERT INTO project_task_numbers VALUES (?, ?)
      ON CONFLICT (project) DO UPDATE SET next_number = excluded.next_number`).run(project, next))
  })
})
