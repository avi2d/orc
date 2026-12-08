import { expect, test } from "bun:test"
import { closeTask, homeFactory, ok, openStore, questionFor, seedQuestion, taskFor } from "../../unit/dispatch/store-fixture"
import { reopenAfterKill } from "./killed-worker"

const makeHome = homeFactory()

for (const checkpoint of ["before", "after"] as const) {
  test("a process killed " + checkpoint + " commit does not leave a closed task with an open question", async () => {
    const home = makeHome()
    const store = await openStore(home)
    const task = taskFor(store.homeId)
    const question = questionFor(task)
    seedQuestion(store)
    store.close()

    const reopened = await reopenAfterKill(new URL("./store-crash-worker.ts", import.meta.url), home, checkpoint)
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
