import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises"
import { hostname, tmpdir } from "node:os"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { ReviewResultV1 } from "@avi2dg/orc-schema"
import { Effect, Schema } from "effect"
import { openExecutor, reserveAttempt } from "../../packages/run/src/entities/executor/index"
import { serveReview } from "../../packages/run/src/entities/review-adapter/index"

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

const startOwner = async (dir: string) => {
  const child = Bun.spawn([process.execPath, "--no-env-file", "--eval", `
    import { BunServices } from "@effect/platform-bun"
    import { Effect } from "effect"
    import { openExecutor, reviewReceipts } from "./packages/run/src/entities/executor/index.ts"
    await Effect.runPromise(openExecutor(${JSON.stringify(dir)}, executor => Effect.scoped(Effect.gen(function*() {
      const receipts = reviewReceipts(executor)
      if ((yield* receipts.accept(${JSON.stringify(key)}, ${JSON.stringify(input)})).kind !== "accepted") throw new Error("not accepted")
      if (!(yield* receipts.reserveSlot(${JSON.stringify(key)}, ${JSON.stringify({ ...interrupted, reason: { ...interrupted.reason, slot: "initial", model: "acme/initial" } })}))) throw new Error("not reserved")
      if (!(yield* receipts.reserveSlot(${JSON.stringify(key)}, ${JSON.stringify(interrupted)}))) throw new Error("lost slot on later turn")
      console.log("ready")
      yield* Effect.promise(() => Bun.stdin.text())
    }))).pipe(Effect.provide(BunServices.layer)))
  `], { cwd: process.cwd(), stdin: "pipe", stdout: "pipe", stderr: "pipe" })
  const reader = child.stdout.getReader()
  try {
    const first = await reader.read()
    expect(new TextDecoder().decode(first.value)).toBe("ready\n")
    return child
  } catch (error) {
    child.kill("SIGKILL")
    await child.exited
    throw new Error("Review owner did not become ready: " + await new Response(child.stderr).text(), { cause: error })
  } finally {
    reader.releaseLock()
  }
}

test("an unserved review home is rejected instead of remaining unknown", () => withExecutor(async (dir) => {
  expect((await handle(dir, "unserved")).results).toEqual([{
    key: { ...key, homeId: "unserved" },
    outcome: { status: "rejected", reason: "The runner does not serve this home" }
  }])
}))

test("a stopped review owner cannot leak capacity or start another review on replay", () => withExecutor(async (dir) => {
  const legacy = new Database(join(dir, "receipts.sqlite"), { create: true })
  legacy.run(`CREATE TABLE review_receipts (
    home_id TEXT NOT NULL, task_id TEXT NOT NULL, attempt_id TEXT NOT NULL, action TEXT NOT NULL,
    input TEXT NOT NULL, result TEXT, running INTEGER NOT NULL DEFAULT 0 CHECK (running IN (0, 1)),
    PRIMARY KEY (home_id, task_id, attempt_id, action)
  ) STRICT`)
  legacy.close()
  const owner = await startOwner(dir)
  try {
    expect((await handle(dir)).results[0]?.outcome.status).toBe("unknown")
    expect((await reserve(dir, "work", "same-home")).kind).toBe("rejected")
    expect((await reserve(dir, "personal", "5")).kind).toBe("new")
    await Bun.write(join(dir, "machine.json"), JSON.stringify({
      slots: 2, homes: { personal: { path: join(dir, "personal"), slots: 2 } }
    }))
    expect((await reserve(dir, "personal", "6")).kind).toBe("rejected")
    owner.kill("SIGKILL")
    await owner.exited
    const reply = await handle(dir)
    expect(reply.results).toEqual([{ key, outcome: { status: "confirmed", value: interrupted } }])
    const value = reply.results[0]?.outcome
    expect(value?.status).toBe("confirmed")
    if (value?.status === "confirmed") expect(Schema.decodeUnknownSync(ReviewResultV1)(value.value)).toEqual(interrupted)
    expect((await reserve(dir, "personal", "6")).kind).toBe("new")
    expect(await handle(dir)).toEqual(reply)
    const db = new Database(join(dir, "receipts.sqlite"))
    try {
      const row = Schema.decodeUnknownSync(Schema.Struct({
        running: Schema.Literal(0), result: Schema.fromJsonString(ReviewResultV1)
      }))(db.query("SELECT running, result FROM review_receipts").get())
      expect(row.result).toEqual(interrupted)
    } finally {
      db.close()
    }
  } finally {
    owner.kill("SIGKILL")
    await owner.exited
  }
}))

test("foreign, inconclusive, or missing ownership cannot free a review slot", () => withExecutor(async (dir) => {
  const owner = await startOwner(dir)
  try {
    owner.kill("SIGKILL")
    await owner.exited
    const db = new Database(join(dir, "receipts.sqlite"))
    try {
      const row = Schema.decodeUnknownSync(Schema.Struct({ owner: Schema.String }))(
        db.query("SELECT owner FROM review_receipts").get()
      )
      const saved = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject))(row.owner)
      for (const ambiguous of [
        { ...saved, host: hostname() + "-other" },
        { ...saved, pid: Number.MAX_SAFE_INTEGER }
      ]) {
        db.query("UPDATE review_receipts SET owner = ?").run(JSON.stringify(ambiguous))
        expect((await handle(dir)).results[0]?.outcome.status).toBe("unknown")
        expect((await reserve(dir, "work", "ambiguous")).kind).toBe("rejected")
      }
      db.run("UPDATE review_receipts SET owner = NULL")
      expect((await handle(dir)).results[0]?.outcome.status).toBe("unknown")
      expect((await reserve(dir, "work", "legacy")).kind).toBe("rejected")
      db.query("UPDATE review_receipts SET owner = ?").run(row.owner)
      expect((await handle(dir)).results[0]?.outcome).toEqual({ status: "confirmed", value: interrupted })
    } finally {
      db.close()
    }
  } finally {
    owner.kill("SIGKILL")
    await owner.exited
  }
}))
