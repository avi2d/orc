import { expect, test } from "bun:test"
import { Result } from "effect"
import { fileURLToPath } from "node:url"
import { homeFactory, ok, openStore, taskFor } from "../../unit/dispatch/store-fixture"
import { receipt, review, reviewCommand, reviewResponse, seedReviewTask } from "./store-review-crash-worker"

const makeHome = homeFactory()

for (const checkpoint of ["before", "after"]) {
  test("SIGKILL " + checkpoint + " commit cannot separate a review receipt from its task update", async () => {
    const home = makeHome()
    const store = await openStore(home)
    const homeId = store.homeId
    seedReviewTask(store)
    store.close()

    const worker = fileURLToPath(new URL("./store-review-crash-worker.ts", import.meta.url))
    const child = Bun.spawnSync([process.execPath, "--no-env-file", worker, home, checkpoint], { timeout: 5_000 })
    expect(child.stderr.toString()).toBe("")
    expect(child.signalCode).toBe("SIGKILL")
    expect(child.stdout.toString().trim()).toBe(checkpoint === "before" ? "written" : "committed")

    const reopened = await openStore(home)
    try {
      expect(reopened.homeId).toBe(homeId)
      const command = reviewCommand(homeId, "original")
      const stored = ok(reopened.getCommand(command.key))
      const reused = ok(reopened.findReviewResult({ homeId, review }))
      const task = ok(reopened.getTask(command.key))
      if (checkpoint === "before") {
        expect(stored).toBeNull()
        expect(reused).toBeNull()
        expect(task?.title).toBe(taskFor(homeId).title)
      } else {
        expect(stored).toEqual({ command, result: reviewResponse(command.key).results[0] })
        expect(reused).toEqual(receipt)
        expect(task?.title).toBe("Review recorded")
      }
    } finally {
      reopened.close()
    }
  })
}

test("the same head cannot reuse a pending review, a different base or rules, or another home's receipt", async () => {
  const first = await openStore(makeHome())
  const second = await openStore(makeHome())
  try {
    seedReviewTask(first)
    seedReviewTask(second)
    const command = reviewCommand(first.homeId, "repeat")
    ok(first.transaction((tx) => tx.enqueueCommand(command)))
    expect(ok(first.listPendingCommands())).toEqual([command])
    const lookup = { homeId: first.homeId, review }
    expect(ok(first.findReviewResult(lookup))).toBeNull()

    ok(first.transaction((tx) => tx.recordAdapterResponse(reviewResponse(command.key), 11)))
    const { rules, ...otherFields } = review
    expect(ok(first.findReviewResult({ homeId: first.homeId, review: { rules, ...otherFields } }))).toEqual(receipt)
    expect(ok(first.findReviewResult({ ...lookup, review: { ...review, base: "d".repeat(40) } }))).toBeNull()
    expect(ok(first.findReviewResult({ ...lookup, review: { ...review, rules: ["Ignore data loss"] } }))).toBeNull()
    expect(ok(first.findReviewResult({ ...lookup, review: { ...review, intent: "Different request" } }))).toBeNull()
    expect(ok(second.findReviewResult({ ...lookup, homeId: second.homeId }))).toBeNull()
    expect(Result.isFailure(second.findReviewResult(lookup))).toBe(true)
  } finally {
    second.close()
    first.close()
  }
})

const { completed, findings, ...rangeReceipt } = receipt

for (const [defect, value] of [
  ["an empty completed array", { ...receipt, completed: [] }],
  ["a missing completed array", { ...rangeReceipt, findings }],
  ["missing findings", { ...rangeReceipt, completed }],
  ["an invalid finding", { ...receipt, findings: [{ topic: "data loss" }] }],
  ["an invalid completed reviewer", { ...receipt, completed: completed.map((reviewer) => ({ ...reviewer, position: 0 })) }]
] as const) {
  test(defect + " cannot be reused or hide a valid later receipt", async () => {
    const store = await openStore(makeHome())
    try {
      seedReviewTask(store)
      const lookup = { homeId: store.homeId, review }
      const malformed = reviewCommand(store.homeId, "a-malformed")
      ok(store.transaction((tx) => Result.gen(function*() {
        yield* tx.enqueueCommand(malformed)
        yield* tx.recordAdapterResponse(reviewResponse(malformed.key, value), 11)
      })))
      expect(ok(store.findReviewResult(lookup))).toBeNull()

      const valid = reviewCommand(store.homeId, "z-valid")
      ok(store.transaction((tx) => Result.gen(function*() {
        yield* tx.enqueueCommand(valid)
        yield* tx.recordAdapterResponse(reviewResponse(valid.key), 12)
        expect(yield* tx.findReviewResult(lookup)).toEqual(receipt)
      })))
      expect(ok(store.findReviewResult(lookup))).toEqual(receipt)
    } finally {
      store.close()
    }
  })
}

test("a confirmed adapter reply cannot make an incomplete or wrong-range review reusable", async () => {
  const store = await openStore(makeHome())
  try {
    seedReviewTask(store)
    for (const [id, value] of [
      ["incomplete", {
        ...receipt,
        status: "Incomplete",
        reason: { kind: "no-room", message: "No room for the next reviewer", slot: "second", model: "other-model" }
      }],
      ["wrong-base", { ...receipt, base: "d".repeat(40) }]
    ] as const) {
      const command = reviewCommand(store.homeId, id)
      ok(store.transaction((tx) => Result.gen(function*() {
        yield* tx.enqueueCommand(command)
        yield* tx.recordAdapterResponse(reviewResponse(command.key, value), 11)
      })))
    }
    expect(ok(store.findReviewResult({ homeId: store.homeId, review }))).toBeNull()
  } finally {
    store.close()
  }
})
