import { Database } from "bun:sqlite"
import { hostname } from "node:os"
import { ReviewResultV1 } from "@avi2dg/orc-schema"
import { Effect, Exit, FileSystem, Predicate, Result, Schema } from "effect"
import { AbsolutePath } from "../../shared/config/index"
import { decodeSecret, RunnerError } from "../../shared/process/index"
import { BootId, currentBootId } from "./boot-id"

const Slots = Schema.Int.check(Schema.isGreaterThan(0))
const Machine = Schema.Struct({
  slots: Slots,
  homes: Schema.Record(Schema.String, Schema.Struct({ path: AbsolutePath, slots: Slots }))
})

export interface Executor {
  readonly dir: string
  readonly machine: typeof Machine.Type
  readonly db: Database
}

export const sql = <A>(operation: string, exec: () => A): Effect.Effect<A, RunnerError> =>
  Effect.try({ try: exec, catch: () => new RunnerError({ detail: "executor SQLite could not " + operation }) })

export const decoder = <S extends Schema.Decoder<unknown>>(schema: S): ((input: unknown) => S["Type"]) => {
  const decode = Schema.decodeUnknownResult(schema)
  return (input) => Result.getOrThrow(decode(input))
}

const ReviewOwner = Schema.Struct({
  token: Schema.NonEmptyString,
  pid: Schema.Int.check(Schema.isGreaterThan(0)),
  host: Schema.NonEmptyString,
  bootId: Schema.optionalKey(BootId),
  result: ReviewResultV1
})
const ReviewOwnerJson = Schema.fromJsonString(ReviewOwner)
const encodeOwner = Schema.encodeResult(ReviewOwnerJson)
export const encodeReviewOwner = (owner: typeof ReviewOwner.Type): string => Result.getOrThrow(encodeOwner(owner))
const decodeReviewOwner = Schema.decodeUnknownResult(ReviewOwnerJson)
const readRunningReviews = decoder(Schema.Array(Schema.Struct({
  home_id: Schema.String, task_id: Schema.String, attempt_id: Schema.String, action: Schema.String, owner: Schema.String
})))

const ownerIsStopped = (owner: typeof ReviewOwner.Type, bootId: string | undefined): boolean => {
  if (owner.host !== hostname()) return false
  if (owner.bootId !== undefined && bootId !== undefined && owner.bootId !== bootId) return true
  const stopped = Effect.runSyncExit(Effect.try({
    try: () => {
      process.kill(owner.pid, 0)
    },
    catch: (error) => Predicate.hasProperty(error, "code") && error.code === "ESRCH" ? "stopped" as const : "inconclusive" as const
  }).pipe(Effect.match({ onSuccess: () => false, onFailure: (outcome) => outcome === "stopped" })))
  return Exit.isSuccess(stopped) && stopped.value
}

const undecodableOwner = {
  version: "review-result.v1",
  status: "Failed",
  reason: { kind: "input", message: "interrupted: the runner could not decode the review owner" }
} satisfies ReviewResultV1

const recoverReviews = (db: Database, bootId: string | undefined): void => {
  const reviews = readRunningReviews(db.query("SELECT home_id, task_id, attempt_id, action, owner FROM review_receipts WHERE running = 1 AND result IS NULL AND owner IS NOT NULL").all())
  const finish = db.query(`UPDATE review_receipts SET running = 0, result = ?, owner = NULL
    WHERE home_id = ? AND task_id = ? AND attempt_id = ? AND action = ? AND running = 1 AND result IS NULL`)
  for (const { home_id, task_id, attempt_id, action, owner } of reviews) {
    const decoded = decodeReviewOwner(owner)
    if (Result.isSuccess(decoded) && !ownerIsStopped(decoded.success, bootId)) continue
    const result = Result.isSuccess(decoded) ? decoded.success.result : undecodableOwner
    finish.run(JSON.stringify(result), home_id, task_id, attempt_id, action)
  }
}

const createTables = `
  CREATE TABLE IF NOT EXISTS attempts (
    id TEXT PRIMARY KEY, home_id TEXT NOT NULL, task_id TEXT NOT NULL,
    action TEXT NOT NULL, project TEXT NOT NULL, branch TEXT NOT NULL,
    input TEXT NOT NULL, queue_id TEXT, started INTEGER NOT NULL DEFAULT 0,
    outcome TEXT, observed_at INTEGER, started_at TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS active_attempts ON attempts (home_id, task_id) WHERE outcome IS NULL;
  CREATE TABLE IF NOT EXISTS review_receipts (
    home_id TEXT NOT NULL, task_id TEXT NOT NULL, attempt_id TEXT NOT NULL, action TEXT NOT NULL,
    input TEXT NOT NULL, result TEXT, owner TEXT, running INTEGER NOT NULL DEFAULT 0 CHECK (running IN (0, 1)),
    PRIMARY KEY (home_id, task_id, attempt_id, action)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS running_reviews ON review_receipts (home_id) WHERE running = 1;
  CREATE TABLE IF NOT EXISTS questions (
    attempt TEXT NOT NULL REFERENCES attempts (id), question TEXT NOT NULL, revision INTEGER NOT NULL,
    text TEXT NOT NULL, deadline INTEGER, closed INTEGER NOT NULL DEFAULT 0, words TEXT, PRIMARY KEY (attempt, question)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS answers (
    attempt TEXT NOT NULL REFERENCES attempts (id), action TEXT NOT NULL, question TEXT NOT NULL,
    revision INTEGER NOT NULL, words TEXT NOT NULL, PRIMARY KEY (attempt, action)
  ) STRICT;
`

export const withExecutorDatabase = <A, E, R>(dir: string, create: boolean, use: (db: Database) => Effect.Effect<A, E, R>): Effect.Effect<A, E | RunnerError, R> =>
  Effect.acquireUseRelease(
    // Without readwrite, Bun 1.4.3 defaults to creating the file even when create is false.
    sql("open receipts", () => new Database(dir + "/receipts.sqlite", { readwrite: true, create, strict: true })),
    (db) => Effect.gen(function*() {
      const bootId = create ? yield* currentBootId : undefined
      yield* sql("prepare receipts", () => {
        db.run("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON")
        if (create) {
          db.run("PRAGMA synchronous = FULL")
          db.transaction(() => {
            db.run(createTables)
            if (db.query("SELECT name FROM pragma_table_info('attempts') WHERE name = 'started_at'").get() === null) {
              db.run("ALTER TABLE attempts ADD COLUMN started_at TEXT")
            }
            recoverReviews(db, bootId)
          }).immediate()
        }
      })
    }).pipe(Effect.andThen(use(db))),
    (db) => Effect.sync(() => db.close())
  )

export const openExecutor = <A, E, R>(dir: string, use: (executor: Executor) => Effect.Effect<A, E, R>): Effect.Effect<A, E | RunnerError, R | FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const source = yield* fs.readFileString(dir + "/machine.json").pipe(Effect.mapError(() => new RunnerError({ detail: "cannot read executor machine.json" })))
    const machine = yield* decodeSecret(source, Machine, "executor machine.json needs a positive machine limit and a path and positive limit for each home")
    const entries = Object.entries(machine.homes)
    if (entries.reduce((sum, [, home]) => sum + home.slots, 0) > machine.slots) {
      return yield* new RunnerError({ detail: "executor home limits exceed the machine limit" })
    }
    const canonical = yield* Effect.forEach(entries, ([id, home]) => fs.realPath(home.path).pipe(
      Effect.map((path) => [id, { ...home, path }] as const),
      Effect.mapError(() => new RunnerError({ detail: "executor home paths must exist on the runner" }))
    ))
    if (new Set(canonical.map(([, home]) => home.path)).size !== entries.length) {
      return yield* new RunnerError({ detail: "executor homes must have distinct paths" })
    }
    const homes = Object.fromEntries(canonical)
    return yield* withExecutorDatabase(dir, true, (db) => use({ dir, machine: { ...machine, homes }, db }))
  })
