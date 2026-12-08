import { expect, test } from "bun:test"
import { Deferred, Effect, Equal, Exit, Fiber, type Schema } from "effect"
import { makeReviewAdapter, ReviewProofUnavailable, type ReviewReceipts, type ReviewRunner } from "../../packages/run/src/entities/review-adapter/index"
import { type AdapterRequestV1, decodeAdapterResponse } from "../../packages/run/src/shared/dispatch-contract/index"

type Request = typeof AdapterRequestV1.Type
const key = {
  schema: "orc.command-key.v1", homeId: "home-a", taskId: "orc-12", attemptId: "attempt-1", action: "review.run:request-1"
} as const
const command = {
  kind: "execute", operation: "review.run", key,
  input: { reviewRequestId: "request-1", review: { head: "a".repeat(40) } }
} as const satisfies Request["commands"][number]
const result = { version: "review-result.v1", status: "Failed", reason: { kind: "input", message: "The base ref could not be resolved." } }
const confirmed = { key, outcome: { status: "confirmed", value: result } }
const batch = (commands: Request["commands"] = [], queries: Request["queries"] = []): string =>
  JSON.stringify({ schema: "orc.adapter.request.v1", commands, queries } satisfies Request)

type Fault = "lost-acceptance-reply" | "lost-result-reply" | "lost-result"
type Stored = { readonly input: Parameters<ReviewReceipts["accept"]>[0]["input"]; readonly result?: Schema.JsonObject }

const fixture = (fault?: Fault, finish: Effect.Effect<void> = Effect.void) => {
  const records = new Map<string, Stored>()
  const id = ({ homeId, taskId, attemptId, action }: Parameters<ReviewReceipts["save"]>[0]) =>
    JSON.stringify([homeId, taskId, attemptId, action])
  let acceptanceCalls = 0
  let pi = 0
  let quota = 0
  const receipts: ReviewReceipts = {
    accept: (review) => Effect.suspend((): ReturnType<ReviewReceipts["accept"]> => {
      acceptanceCalls++
      const identity = id(review.key)
      const stored = records.get(identity)
      if (stored !== undefined) {
        if (!Equal.equals(stored.input, review.input)) return Effect.succeed({ kind: "conflict" })
        return Effect.succeed(stored.result === undefined ? { kind: "pending" } : { kind: "saved", result: stored.result })
      }
      records.set(identity, { input: review.input })
      return fault === "lost-acceptance-reply"
        ? Effect.fail(new ReviewProofUnavailable())
        : Effect.succeed({ kind: "accepted" })
    }),
    save: (key, value) => Effect.suspend(() => {
      const identity = id(key)
      const stored = records.get(identity)
      if (stored === undefined || stored.result !== undefined) throw new Error("save requires a pending acceptance")
      if (fault !== "lost-result") records.set(identity, { ...stored, result: value })
      return fault === undefined ? Effect.void : Effect.fail(new ReviewProofUnavailable())
    })
  }
  const run: ReviewRunner = () => Effect.sync(() => { quota++; pi++ }).pipe(Effect.andThen(finish), Effect.as(result))
  return { handle: () => makeReviewAdapter({ receipts, run }), calls: () => ({ acceptance: acceptanceCalls, pi, quota }) }
}

const retry = batch([command])

test("replays the durable review result when saving it succeeded but the reply was lost", async () => {
  const runner = fixture("lost-result-reply")
  const first = await Effect.runPromise(runner.handle()(retry))
  expect(first.results[0]?.outcome.status).toBe("unknown")

  const second = await Effect.runPromise(runner.handle()(retry))
  expect(second.results).toEqual([confirmed])
  expect(await Effect.runPromise(decodeAdapterResponse(JSON.stringify(second)))).toEqual(second)
  expect(runner.calls()).toEqual({ acceptance: 2, pi: 1, quota: 1 })
})

test.each([
  ["lost-acceptance-reply", 0],
  ["lost-result", 1]
] as const)("leaves %s unknown across retries without another launch", async (fault, starts) => {
  const runner = fixture(fault)
  for (let i = 0; i < 2; i++) {
    const response = await Effect.runPromise(runner.handle()(retry))
    expect(response.results[0]?.key).toEqual(key)
    expect(response.results[0]?.outcome.status).toBe("unknown")
  }
  expect(runner.calls()).toEqual({ acceptance: 2, pi: starts, quota: starts })
})

test("a repeat while the accepted review is running does not start Pi or read quota again", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const started = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const runner = fixture(undefined, Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release))))
    const first = yield* Effect.forkChild(runner.handle()(retry))
    yield* Deferred.await(started)
    const pending = yield* runner.handle()(retry)
    expect(pending.results[0]?.outcome.status).toBe("unknown")
    yield* Deferred.succeed(release, undefined)
    expect((yield* Fiber.join(first)).results).toEqual([confirmed])
    expect(runner.calls()).toEqual({ acceptance: 2, pi: 1, quota: 1 })
  }))
})

test("binds the review input to its key and allows another request in the same attempt", async () => {
  const runner = fixture()
  const anotherKey = { ...key, action: "review.run:request-2" }
  const changed = { ...command, input: { ...command.input, review: { head: "b".repeat(40) } } }
  const next = { ...command, key: anotherKey, input: { ...command.input, reviewRequestId: "request-2" } }
  const { results } = await Effect.runPromise(runner.handle()(batch([command, changed, next, command])))
  expect(results[0]).toEqual(confirmed)
  expect(results[1]?.outcome.status).toBe("rejected")
  expect(results[2]).toEqual({ ...confirmed, key: anotherKey })
  expect(results[3]).toEqual(confirmed)
  expect(runner.calls()).toEqual({ acceptance: 4, pi: 2, quota: 2 })
})

test("empty, unsupported, and invalid work never reaches receipts, quota, or Pi", async () => {
  const runner = fixture()
  const handle = runner.handle()
  expect(await Effect.runPromise(handle(batch()))).toEqual({ schema: "orc.adapter.response.v1", results: [], observations: [] })
  const invalid = [
    { ...command, key: { ...key, attemptId: null } },
    { ...command, key: { ...key, action: "review.run" } },
    { ...command, input: { ...command.input, reviewRequestId: "request-2" } },
    { ...command, input: { reviewRequestId: "request-1" } }
  ]
  const { results, observations } = await Effect.runPromise(handle(batch([
    { ...command, operation: "start-attempt" }, ...invalid
  ], [{ kind: "quota", objectId: "model" }])))
  expect(results.map(({ outcome }) => outcome.status)).toEqual(["unsupported", "rejected", "rejected", "rejected", "rejected"])
  expect(observations[0]?.reading.status).toBe("unsupported")
  expect(Exit.isFailure(await Effect.runPromiseExit(handle(retry.replace("orc.adapter.request.v1", "orc.adapter.request.v2"))))).toBe(true)
  expect(runner.calls()).toEqual({ acceptance: 0, pi: 0, quota: 0 })
})
