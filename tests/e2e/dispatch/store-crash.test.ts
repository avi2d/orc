import { expect, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { closeTask, homeFactory, ok, openStore, questionFor, seedQuestion, taskFor } from "../../unit/dispatch/store-fixture"

const makeHome = homeFactory()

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
        expect(ok(reopened.getTask(task))).toEqual(task)
        expect(ok(reopened.listOpenQuestions())).toEqual([question])
      } else {
        expect(ok(reopened.getTask(task))).toEqual(closeTask(task))
        expect(ok(reopened.listOpenQuestions())).toEqual([])
        expect(ok(reopened.getQuestion(question))?.state.kind).toBe("withdrawn")
      }
    } finally {
      reopened.close()
    }
  })
}
