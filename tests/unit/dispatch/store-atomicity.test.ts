import { Database } from "bun:sqlite"
import { afterEach, expect, test } from "bun:test"
import { rmSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { DISPATCH_DB_FILENAME } from "../../../packages/run/src/entities/dispatch-store/index"
import { closeTask, newHome, openStore, questionFor, seedQuestion, taskFor } from "./store-fixture"

const homes: string[] = []
const makeHome = () => {
  const home = newHome()
  homes.push(home)
  return home
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

for (const checkpoint of ["before", "after"]) {
  test("a process killed " + checkpoint + " commit does not leave a closed task with an open question", async () => {
    const home = makeHome()
    const store = await openStore(home)
    const task = taskFor(store.homeId)
    const question = questionFor(task)
    seedQuestion(store)
    store.close()

    const worker = fileURLToPath(new URL("./store-crash-worker.ts", import.meta.url))
    const child = Bun.spawnSync([process.execPath, "--no-env-file", worker, home, checkpoint], { timeout: 5_000 })
    expect(child.stderr.toString()).toBe("")
    expect(child.signalCode).toBe("SIGKILL")
    expect(child.stdout.toString().trim()).toBe(checkpoint === "before" ? "written" : "committed")

    const reopened = await openStore(home)
    try {
      expect(reopened.homeId).toBe(task.homeId)
      if (checkpoint === "before") {
        expect(reopened.getTask(task)).toEqual(task)
        expect(reopened.listOpenQuestions()).toEqual([question])
      } else {
        expect(reopened.getTask(task)).toEqual(closeTask(task))
        expect(reopened.listOpenQuestions()).toEqual([])
        expect(reopened.getQuestion(question)?.state.kind).toBe("withdrawn")
      }
    } finally {
      reopened.close()
    }
  })
}

test("a retained reader snapshot does not block a dispatcher commit or expose uncommitted changes", async () => {
  const home = makeHome()
  const store = await openStore(home)
  const reader = new Database(join(home, DISPATCH_DB_FILENAME), { readonly: true })
  const lists = reader.query<{ status: string }, []>("SELECT status FROM tasks")
  try {
    seedQuestion(store)
    reader.run("BEGIN")
    expect(lists.get()?.status).toBe("waiting")
    store.transaction((tx) => {
      tx.updateTask(1, closeTask(taskFor(store.homeId)))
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
    store.transaction((tx) => {
      for (let index = 0; index < 1_000; index++) {
        const archived = { ...task, taskId: "archive-" + index }
        tx.insertTask(archived)
        tx.insertQuestion(questionFor(archived))
        tx.updateTask(1, closeTask(archived))
      }
    })
    expect(store.listClosedTasks()).toHaveLength(1_000)
    db.run("UPDATE tasks SET record = json_remove(record, '$.title') WHERE status = 'closed'")
    db.run("UPDATE questions SET record = json_remove(record, '$.text') WHERE status = 'withdrawn'")
    expect(store.listCurrentTasks()).toEqual([task])
    expect(store.listOpenQuestions()).toEqual([questionFor(task)])
  } finally {
    db.close()
    store.close()
  }
})
