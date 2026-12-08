import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import * as BunServices from "@effect/platform-bun/BunServices"
import { Effect } from "effect"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { DISPATCH_DB_FILENAME, type DispatchStore } from "../../../packages/run/src/entities/dispatch-store/index"
import { importLegacyBacklog } from "../../../packages/run/src/features/importing-backlog/index"
import { commit, homeFactory, ok, openStore, taskFor } from "./store-fixture"

const home = homeFactory()
const importCopy = (root: string, store: DispatchStore) =>
  Effect.runPromise(importLegacyBacklog(root, store).pipe(Effect.provide(BunServices.layer)))

const write = (root: string, folder: string, id: string, fields: string, project = "orc") => {
  mkdirSync(join(root, folder), { recursive: true })
  const file = join(root, folder, id + ".md")
  writeFileSync(file, `---\nid: ${id}\ntitle: A task to migrate\nproject: ${project}\nmachine: null\ncreated: 2026-10-27T10:00:00.000Z\n${fields}\n---\nKeep this body.\n`)
  return file
}

const finish = "outcome: dropped\nreason: No longer needed\nclosed_at: 2026-10-27T11:00:00.000Z"

const pending = `depends_on: [orc-3]
parent: orc-3
priority: 0
hold_reason: Ask before proceeding
hold_until: 2026-12-01
hold_questions:
  - id: region
    text: Which region?
parked_branch: example
parked_questions:
  - id: database
    text: Which database?
    answer: SQLite
    answered_at: 2026-10-28T10:00:00.000Z
    decider: owner`

const fixture = (root: string) => {
  const file = write(root, "new", "task-6", pending)
  write(root, "closed", "orc-3", `depends_on: []\n${finish}`)
  write(root, "new", "task-9", "depends_on: []", "other")
  mkdirSync(join(root, "ids"))
  writeFileSync(join(root, "ids", "orc-12"), "")
  writeFileSync(join(root, "ids", "retired-4"), "")
  return file
}

test("two imports of a copy match and retain links, open questions, answers and reserved IDs", async () => {
  const root = home()
  const file = fixture(root)
  const original = readFileSync(file)
  const homes = [home(), home()]
  const reports = []
  for (const destination of homes) {
    const store = await openStore(destination)
    try {
      const report = await importCopy(root, store)
      reports.push(report)
      expect(report).toMatchObject({ status: "matched", tasks: 3, questions: 2, answers: 1, links: 2,
        nextNumbers: [{ project: "orc", next: 13 }, { project: "other", next: 10 }, { project: "retired", next: 5 }] })
      expect(await importCopy(root, store)).toEqual(report)
      const ref = { homeId: store.homeId, taskId: "task-6" }
      const parent = { ...ref, taskId: "orc-3" }
      expect(ok(store.getTask(ref))).toMatchObject({
        body: "Keep this body.\n", parent, dependsOn: [parent], priority: 0, state: { kind: "waiting" },
        hold: { until: new Date(2026, 11, 2).getTime(), questions: [{ questionId: "region", questionRevision: 1 }] }
      })
      expect(ok(store.listClosedTasks())).toMatchObject([{ taskId: "orc-3", state: { kind: "closed", outcome: "dropped" } }])
      expect(ok(store.listOpenQuestions())).toMatchObject([{ text: "Which region?", questionId: "region" }])
      expect(ok(store.getQuestion({ ...ref, questionId: "database", questionRevision: 1 }))).toMatchObject({
        state: { kind: "answered", words: "SQLite" }
      })
      const db = new Database(join(destination, DISPATCH_DB_FILENAME), { readonly: true })
      expect(db.query(`SELECT json_extract(record, '$.answer.decider') AS decider
        FROM question_display WHERE task_id = 'task-6' AND question_id = 'database'`).get()).toEqual({ decider: "owner" })
      db.close()
    } finally {
      store.close()
    }
  }
  expect(reports[0]).toEqual(reports[1])
  expect(readFileSync(file)).toEqual(original)
})

test("a live hold imports its until day as the local midnight after it, not the UTC start of that day", async () => {
  const root = home()
  fixture(root)
  const store = await openStore(home())
  try {
    expect(await importCopy(root, store)).toMatchObject({ status: "matched" })
    const until = ok(store.getTask({ homeId: store.homeId, taskId: "task-6" }))?.hold?.until
    expect(until).toBe(new Date(2026, 11, 2).getTime())
    expect(until).not.toBe(Date.UTC(2026, 11, 1))
  } finally {
    store.close()
  }
})

test("a mismatch in either the source or the saved rows stops reconciliation without overwriting", async () => {
  const root = home()
  const file = fixture(root)
  const destination = home()
  const store = await openStore(destination)
  try {
    expect(await importCopy(root, store)).toMatchObject({ status: "matched" })
    const original = readFileSync(file)
    writeFileSync(file, original.toString().replace("SQLite", "different words"))
    expect(await importCopy(root, store)).toEqual({ status: "blocked", reason: "The legacy snapshot differs from the previous import" })
    expect(ok(store.getQuestion({ homeId: store.homeId, taskId: "task-6", questionId: "database", questionRevision: 1 })))
      .toMatchObject({ state: { kind: "answered", words: "SQLite" } })
    writeFileSync(file, original)
    const db = new Database(join(destination, DISPATCH_DB_FILENAME))
    db.run("UPDATE project_task_numbers SET next_number = 2 WHERE project = 'orc'")
    expect(await importCopy(root, store)).toEqual({ status: "blocked", reason: "Different next number row: orc" })
    expect(db.query("SELECT next_number FROM project_task_numbers WHERE project = 'orc'").get()).toEqual({ next_number: 2 })
    db.close()
  } finally {
    store.close()
  }
})

test("an unrepresentable question rolls back all writes, and the corrected copy can be imported", async () => {
  const root = home()
  const file = fixture(root)
  const original = readFileSync(file)
  writeFileSync(file, original.toString().replace("Which database?", '""'))
  const store = await openStore(home())
  try {
    expect(await importCopy(root, store)).toMatchObject({ status: "blocked" })
    expect(ok(store.listCurrentTasks())).toEqual([])
    expect(ok(store.listClosedTasks())).toEqual([])
    expect(ok(store.listOpenQuestions())).toEqual([])
    writeFileSync(file, original)
    expect(await importCopy(root, store)).toMatchObject({ status: "matched" })
  } finally {
    store.close()
  }
})

test("taken tasks and an already populated destination are refused", async () => {
  const root = home()
  write(root, "taken", "orc-1", "depends_on: []")
  const store = await openStore(home())
  try {
    expect(await importCopy(root, store)).toMatchObject({ status: "blocked", reason: expect.stringContaining("orc-1 is taken") })
    expect(ok(store.listCurrentTasks())).toEqual([])
    const other = home()
    fixture(other)
    commit(store, (tx) => ok(tx.insertTask(taskFor(store.homeId))))
    expect(await importCopy(other, store)).toMatchObject({ status: "blocked", reason: expect.stringContaining("already contains task data") })
    expect(ok(store.listCurrentTasks()).map((task) => task.taskId)).toEqual(["sample-1"])
  } finally {
    store.close()
  }
})
