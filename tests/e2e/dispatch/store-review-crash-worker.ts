import { Result, type Schema } from "effect"
import type { DispatchStore } from "../../../packages/run/src/entities/dispatch-store/index"
import type { AdapterResponseV1, CommandKeyV1, CommandV1 } from "../../../packages/run/src/shared/dispatch-contract/index"
import { ok, openStore, taskFor } from "../../unit/dispatch/store-fixture"

const range = { base: "a".repeat(40), mergeBase: "b".repeat(40), head: "c".repeat(40) }

export const review = {
  ...range,
  repo: "sample",
  diff: "+sample",
  intent: null,
  writerModel: null,
  reviewers: { default: [{ slot: "review", models: ["model"] }] },
  rules: ["Report data loss"]
}

export const receipt = {
  ...range,
  version: "review-result.v1",
  status: "Completed",
  findings: [],
  completed: [{ slot: "review", model: "model", position: 1, passed: [] }]
}

export const reviewCommand = (homeId: string, id: string): Extract<typeof CommandV1.Type, { kind: "execute" }> => ({
  kind: "execute",
  operation: "review.run",
  key: {
    schema: "orc.command-key.v1", homeId, taskId: taskFor(homeId).taskId, attemptId: "a1", action: "review.run:" + id
  },
  input: { reviewRequestId: id, review }
})

export const reviewResponse = (
  key: typeof CommandKeyV1.Type, value: Schema.Json = receipt
): typeof AdapterResponseV1.Type => ({
  schema: "orc.adapter.response.v1", observations: [],
  results: [{ key, outcome: { status: "confirmed", value } }]
})

export const seedReviewTask = (store: DispatchStore): void => {
  const task = taskFor(store.homeId)
  ok(store.transaction((tx) => Result.gen(function*() {
    yield* tx.insertTask({ ...task, kind: "ship", state: { kind: "assigned", attemptId: "a1" } })
    yield* tx.insertAttempt({
      schema: "orc.attempt.v1", homeId: store.homeId, taskId: task.taskId, attemptId: "a1",
      runnerId: "west", revision: 1, state: { kind: "running" }
    })
  })))
}

if (import.meta.main) {
  const home = process.argv.at(2)
  const checkpoint = process.argv.at(3)
  if (home === undefined || (checkpoint !== "before" && checkpoint !== "after")) {
    throw new Error("Expected home and a before or after commit checkpoint")
  }
  const store = await openStore(home)
  const command = reviewCommand(store.homeId, "original")
  ok(store.transaction((tx) => Result.gen(function*() {
    yield* tx.enqueueCommand(command)
    yield* tx.recordAdapterResponse(reviewResponse(command.key), 11)
    yield* tx.updateTask(1, {
      ...taskFor(store.homeId), kind: "ship", state: { kind: "assigned", attemptId: "a1" },
      revision: 2, title: "Review recorded"
    })
    if (checkpoint === "before") {
      console.log("written")
      process.kill(process.pid, "SIGKILL")
    }
  })))
  console.log("committed")
  process.kill(process.pid, "SIGKILL")
}
