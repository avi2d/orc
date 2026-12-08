import { Database } from "bun:sqlite"
import { Effect, FileSystem, Result, Schema } from "effect"
import { AbsolutePath } from "../../shared/config/index"
import { decodeSecret, RunnerError } from "../../shared/process/index"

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

const createTables = `
  CREATE TABLE IF NOT EXISTS attempts (
    id TEXT PRIMARY KEY, home_id TEXT NOT NULL, task_id TEXT NOT NULL,
    action TEXT NOT NULL, project TEXT NOT NULL, branch TEXT NOT NULL,
    input TEXT NOT NULL, queue_id TEXT, started INTEGER NOT NULL DEFAULT 0,
    outcome TEXT, observed_at INTEGER
  ) STRICT;
  CREATE INDEX IF NOT EXISTS active_attempts ON attempts (home_id, task_id) WHERE outcome IS NULL;
  CREATE TABLE IF NOT EXISTS review_receipts (
    home_id TEXT NOT NULL, task_id TEXT NOT NULL, attempt_id TEXT NOT NULL, action TEXT NOT NULL,
    input TEXT NOT NULL, result TEXT, running INTEGER NOT NULL DEFAULT 0 CHECK (running IN (0, 1)),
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
    sql("open receipts", () => new Database(dir + "/receipts.sqlite", { create, strict: true })),
    (db) => sql("prepare receipts", () => {
      db.run("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON")
      if (create) {
        db.run("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL")
        db.run(createTables)
      }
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
