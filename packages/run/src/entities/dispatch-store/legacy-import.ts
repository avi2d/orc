import type { Database } from "bun:sqlite"
import { Result } from "effect"
import type { OpenItem } from "../attention/index"
import { cliWrites, type QuestionDisplay, type TaskDisplay } from "./cli-records"
import { type QuestionRecord, type QuestionRef, type TaskRecord, taskWrites } from "./records"
import { immediateTransaction, refuse, sqlite, type StoreResult } from "./result"

export interface LegacySnapshot {
  readonly sourceHash: string
  readonly tasks: ReadonlyArray<TaskRecord>
  readonly questions: ReadonlyArray<QuestionRecord>
  readonly taskDisplays: ReadonlyArray<{ readonly taskId: string; readonly display: TaskDisplay }>
  readonly questionDisplays: ReadonlyArray<{ readonly ref: QuestionRef; readonly display: QuestionDisplay }>
  readonly inbox: ReadonlyArray<OpenItem>
  readonly numbers: ReadonlyArray<{ readonly project: string; readonly next: number }>
}

type Rows<A = string | number> = ReadonlyArray<{ readonly key: string; readonly value: A }>

const reconcile = (table: string, expected: Rows<unknown>, actual: Rows<unknown>): StoreResult<void> => {
  const byKey = new Map(actual.map(({ key, value }) => [key, value]))
  for (const { key, value } of expected) {
    const found = byKey.get(key)
    if (found === undefined) return refuse(`Missing ${table} row: ${key}`)
    if (!Bun.deepEquals(found, value)) return refuse(`Different ${table} row: ${key}`)
    byKey.delete(key)
  }
  const extra = byKey.keys().next()
  return extra.done ? Result.void : refuse(`Unexpected ${table} row: ${extra.value}`)
}

const compareRows = (db: Database, table: string, expected: Rows, sql: string, json: boolean): StoreResult<void> =>
  Result.flatMap(sqlite(() => {
    const rows = db.query<Rows[number], []>(sql).all()
    // The store's validator can reorder JSON properties; compare values, not serialization order.
    const normalize = (input: Rows): Rows<unknown> => json ? input.map(({ key, value }) => ({ key, value: JSON.parse(String(value)) })) : input
    return [normalize(expected), normalize(rows)] as const
  }), ([want, have]) => reconcile(table, want, have))

const verify = (db: Database, snapshot: LegacySnapshot): StoreResult<void> => Result.gen(function*() {
  yield* compareRows(db, "task", snapshot.tasks.map((task) => ({ key: task.taskId, value: JSON.stringify(task) })),
    "SELECT task_id AS key, record AS value FROM tasks ORDER BY key", true)
  yield* compareRows(db, "question", snapshot.questions.map((question) => ({
    key: JSON.stringify([question.taskId, question.questionId, question.questionRevision]), value: JSON.stringify(question)
  })), "SELECT json_array(task_id, question_id, revision) AS key, record AS value FROM questions ORDER BY key", true)
  yield* compareRows(db, "task display", snapshot.taskDisplays.map(({ taskId, display }) => ({ key: taskId, value: JSON.stringify(display) })),
    "SELECT task_id AS key, record AS value FROM task_display ORDER BY key", true)
  yield* compareRows(db, "question display", snapshot.questionDisplays.map(({ ref, display }) => ({
    key: JSON.stringify([ref.taskId, ref.questionId, ref.questionRevision]), value: JSON.stringify(display)
  })), "SELECT json_array(task_id, question_id, revision) AS key, record AS value FROM question_display ORDER BY key", true)
  yield* compareRows(db, "Inbox item", snapshot.inbox.map(({ id, item }) => ({ key: id, value: JSON.stringify(item) })),
    "SELECT item_id AS key, record AS value FROM inbox_items ORDER BY key", true)
  yield* compareRows(db, "next number", snapshot.numbers.map(({ project, next }) => ({ key: project, value: next })),
    "SELECT project AS key, next_number AS value FROM project_task_numbers ORDER BY key", false)
})

const count = (db: Database, sql: string): StoreResult<number> =>
  Result.map(sqlite(() => db.query<{ found: number }, []>(sql).get()), (row) => row?.found ?? 0)

export const applyLegacySnapshot = (db: Database, homeId: string, snapshot: LegacySnapshot): StoreResult<void> =>
  immediateTransaction(db, (requireOpen) => Result.gen(function*() {
    const active = yield* count(db, `SELECT EXISTS (
      SELECT 1 FROM attempts UNION ALL SELECT 1 FROM commands UNION ALL SELECT 1 FROM observations
    ) AS found`)
    if (active !== 0) return yield* refuse("The destination is not a staging database: it has dispatch activity")
    const saved = yield* sqlite(() => db.query<{ source_hash: string }, []>("SELECT source_hash FROM legacy_import").get())
    if (saved !== null) {
      if (saved.source_hash !== snapshot.sourceHash) return yield* refuse("The legacy snapshot differs from the previous import")
      return yield* verify(db, snapshot)
    }
    const occupied = yield* count(db, `SELECT EXISTS (
      SELECT 1 FROM tasks UNION ALL SELECT 1 FROM questions
      UNION ALL SELECT 1 FROM task_display UNION ALL SELECT 1 FROM question_display
      UNION ALL SELECT 1 FROM inbox_items UNION ALL SELECT 1 FROM project_task_numbers
    ) AS found`)
    if (occupied !== 0) return yield* refuse("The destination already contains task data from outside this import")
    const writes = taskWrites(db, homeId, requireOpen)
    for (const task of snapshot.tasks) yield* writes.insertTask(task)
    for (const question of snapshot.questions) yield* writes.insertQuestion(question)
    const displays = cliWrites(db, homeId, requireOpen)
    for (const { taskId, display } of snapshot.taskDisplays) yield* displays.putTaskDisplay(taskId, display)
    for (const { ref, display } of snapshot.questionDisplays) yield* displays.putQuestionDisplay(ref, display)
    for (const { id, item } of snapshot.inbox) yield* displays.writeInboxItem(id, null, item)
    yield* sqlite(() => {
      const number = db.query("INSERT INTO project_task_numbers (project, next_number) VALUES (?, ?)")
      for (const { project, next } of snapshot.numbers) number.run(project, next)
    })
    yield* verify(db, snapshot)
    yield* sqlite(() => db.query("INSERT INTO legacy_import (singleton, source_hash) VALUES (1, ?)").run(snapshot.sourceHash))
  }))
