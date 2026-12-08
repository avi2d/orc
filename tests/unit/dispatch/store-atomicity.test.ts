import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { join } from "node:path"
import { DISPATCH_DB_FILENAME } from "../../../packages/run/src/entities/dispatch-store/index"
import { closeTask, commit, homeFactory, ok, openStore, questionFor, seedQuestion, taskFor } from "./store-fixture"

const makeHome = homeFactory()

test("a retained reader snapshot does not block a dispatcher commit or expose uncommitted changes", async () => {
  const home = makeHome()
  const store = await openStore(home)
  const reader = new Database(join(home, DISPATCH_DB_FILENAME), { readonly: true })
  const lists = reader.query<{ status: string }, []>("SELECT status FROM tasks")
  try {
    seedQuestion(store)
    reader.run("BEGIN")
    expect(lists.get()?.status).toBe("waiting")
    commit(store, (tx) => {
      ok(tx.updateTask(1, closeTask(taskFor(store.homeId))))
      expect(lists.get()?.status).toBe("waiting")
    })
    expect(lists.get()?.status).toBe("waiting")
    reader.run("COMMIT")
    expect(lists.get()?.status).toBe("closed")
  } finally {
    reader.close()
    store.close()
  }
})

test("current lists do not decode archived tasks or withdrawn questions", async () => {
  const home = makeHome()
  const store = await openStore(home)
  const db = new Database(join(home, DISPATCH_DB_FILENAME))
  try {
    const task = taskFor(store.homeId)
    seedQuestion(store)
    commit(store, (tx) => {
      for (let index = 0; index < 1_000; index++) {
        const archived = { ...task, taskId: "archive-" + index }
        ok(tx.insertTask(archived))
        ok(tx.insertQuestion(questionFor(archived)))
        ok(tx.updateTask(1, closeTask(archived)))
      }
    })
    expect(ok(store.listClosedTasks())).toHaveLength(1_000)
    db.run("UPDATE tasks SET record = json_remove(record, '$.title') WHERE status = 'closed'")
    db.run("UPDATE questions SET record = json_remove(record, '$.text') WHERE status = 'withdrawn'")
    expect(ok(store.listCurrentTasks())).toEqual([task])
    expect(ok(store.listOpenQuestions())).toEqual([questionFor(task)])
  } finally {
    db.close()
    store.close()
  }
})
