import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { hostname, tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { BunServices } from "@effect/platform-bun"
import { ReviewResultV1 } from "@avi2dg/orc-schema"
import { Effect, Schema } from "effect"
import { openExecutor, reserveAttempt, reviewReceipts } from "../../packages/run/src/entities/executor/index"
import { serveReview } from "../../packages/run/src/entities/review-adapter/index"
import { skipReason } from "../lib/test-skips"

const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)))

const key = {
  schema: "orc.command-key.v1", homeId: "work", taskId: "orc-4", attemptId: "a", action: "review.run:r1"
} as const
const range = { base: "a".repeat(40), mergeBase: "a".repeat(40), head: "b".repeat(40) }
const input = { reviewRequestId: "r1", review: { base: range.base, head: range.head } }
const interrupted = {
  version: "review-result.v1", status: "Failed", ...range,
  reason: { kind: "agent", message: "interrupted", slot: "review", model: "acme/reader" }
} as const

const withExecutor = async (use: (dir: string) => Promise<void>) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "orc-review-recovery-")))
  try {
    await mkdir(join(dir, "work"))
    await mkdir(join(dir, "personal"))
    await Bun.write(join(dir, "machine.json"), JSON.stringify({
      slots: 2, homes: {
        work: { path: join(dir, "work"), slots: 1 },
        personal: { path: join(dir, "personal"), slots: 1 }
      }
    }))
    await use(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const handle = (dir: string, homeId: string = key.homeId) => run(serveReview({
  executorDir: dir,
  resolveProtectedReview: () => Effect.die("A replay or rejection must not resolve a checkout"),
  quotaExecutable: join(dir, "quota-must-not-run")
}, JSON.stringify({
  schema: "orc.adapter.request.v1", queries: [],
  commands: [{ kind: "execute", key: { ...key, homeId }, operation: "review.run", input }]
})))

const reserve = (dir: string, homeId: string, attemptId: string) => run(openExecutor(dir, (executor) =>
  reserveAttempt(executor, {
    ...key, homeId, attemptId, taskId: "orc-" + attemptId, action: "enqueue"
  }, { checkout: join(dir, homeId), provider: "acme", body: "" }, join(dir, homeId))
))

const seedRunningReview = (dir: string, owner: string | null) =>
  run(openExecutor(dir, ({ db }) => Effect.sync(() =>
    db.query(`INSERT INTO review_receipts (home_id, task_id, attempt_id, action, input, owner, running)
      VALUES (?, ?, ?, ?, ?, ?, 1)`).run(key.homeId, key.taskId, key.attemptId, key.action, JSON.stringify(input), owner)
  )))

test("an unserved review home is rejected instead of remaining unknown", () => withExecutor(async (dir) => {
  expect((await handle(dir, "unserved")).results).toEqual([{
    key: { ...key, homeId: "unserved" },
    outcome: { status: "rejected", reason: "The runner does not serve this home" }
  }])
}))

test("an undecodable review owner cannot block a new attempt or leave the review pending", () => withExecutor(async (dir) => {
  await seedRunningReview(dir, JSON.stringify({ host: "", pid: process.pid, token: "owner", result: interrupted }))
  expect((await reserve(dir, "work", "5")).kind).toBe("new")
  const result = {
    version: "review-result.v1", status: "Failed",
    reason: { kind: "input", message: "interrupted: the runner could not decode the review owner" }
  } satisfies ReviewResultV1
  expect((await handle(dir)).results).toEqual([{ key, outcome: { status: "confirmed", value: result } }])
  const db = new Database(join(dir, "receipts.sqlite"))
  try {
    const row = Schema.decodeUnknownSync(Schema.Struct({
      running: Schema.Literal(0), result: Schema.fromJsonString(ReviewResultV1)
    }))(db.query("SELECT running, result FROM review_receipts").get())
    expect(row.result).toEqual(result)
  } finally {
    db.close()
  }
}))

const unsupportedBootPlatform = process.platform !== "linux" && process.platform !== "darwin"
const kernelBootId = async () => (process.platform === "darwin"
  ? (await promisify(execFile)("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"], { encoding: "utf8" })).stdout
  : await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim().toLowerCase()

const needsBootId = "needs the Linux or macOS boot ID"

test.skipIf(unsupportedBootPlatform)(skipReason(needsBootId, "a reused live PID from an earlier boot cannot hold a review slot or leave the review pending"), () => withExecutor(async (dir) => {
  const bootId = await kernelBootId()
  const earlierBootId = bootId === "00000000-0000-4000-8000-000000000001"
    ? "00000000-0000-4000-8000-000000000002"
    : "00000000-0000-4000-8000-000000000001"
  await seedRunningReview(dir, JSON.stringify({ host: hostname(), pid: process.pid, bootId: earlierBootId, token: "owner", result: interrupted }))
  expect((await handle(dir)).results).toEqual([{ key, outcome: { status: "confirmed", value: interrupted } }])
  expect((await reserve(dir, "work", "5")).kind).toBe("new")
}))

test.skipIf(unsupportedBootPlatform)(skipReason(needsBootId, "a live review owner from this boot keeps its slot and the reservation writes its boot ID"), () => withExecutor(async (dir) => {
  const bootId = await kernelBootId()
  await run(openExecutor(dir, (executor) => Effect.scoped(Effect.gen(function*() {
    const receipts = reviewReceipts(executor)
    expect((yield* receipts.accept(key, input)).kind).toBe("accepted")
    expect(yield* receipts.reserveSlot(key, interrupted)).toBe(true)
    const row = yield* Schema.decodeUnknownEffect(Schema.Struct({
      owner: Schema.fromJsonString(Schema.Struct({ bootId: Schema.String }))
    }))(executor.db.query("SELECT owner FROM review_receipts").get())
    expect(row.owner.bootId).toBe(bootId)
    expect((yield* Effect.promise(() => handle(dir))).results[0]?.outcome.status).toBe("unknown")
    expect((yield* Effect.promise(() => reserve(dir, "work", "5"))).kind).toBe("rejected")
  }))))
}))

test.each([
  ["legacy", JSON.stringify({ host: hostname(), pid: process.pid, token: "owner", result: interrupted })],
  ["foreign", JSON.stringify({ host: hostname() + "-other", pid: process.pid, token: "owner", result: interrupted })],
  ["inconclusive", JSON.stringify({ host: hostname(), pid: Number.MAX_SAFE_INTEGER, token: "owner", result: interrupted })],
  ["missing", null]
] as const)("%s ownership cannot free a review slot without proof", (_label, owner) => withExecutor(async (dir) => {
  await seedRunningReview(dir, owner)
  expect((await handle(dir)).results[0]?.outcome.status).toBe("unknown")
  expect((await reserve(dir, "work", "5")).kind).toBe("rejected")
}))
