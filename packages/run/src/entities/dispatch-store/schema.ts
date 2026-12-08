import type { Database } from "bun:sqlite"
import { Result } from "effect"
import { immediateTransaction, refuse, sqlite, type StoreResult } from "./result"
import { cliSchema } from "./cli-schema"
import { migrateReviewLookup } from "./review-schema"

const schemaVersion = 2

const schema = `
  CREATE TABLE dispatch_home (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    home_id TEXT NOT NULL UNIQUE
  ) STRICT;

  CREATE TABLE tasks (
    task_id TEXT PRIMARY KEY,
    record TEXT NOT NULL,
    revision INTEGER GENERATED ALWAYS AS (record ->> '$.revision') VIRTUAL NOT NULL,
    status TEXT GENERATED ALWAYS AS (record ->> '$.state.kind') VIRTUAL NOT NULL,
    created INTEGER GENERATED ALWAYS AS (record ->> '$.created') VIRTUAL NOT NULL,
    assigned_attempt TEXT GENERATED ALWAYS AS (record ->> '$.state.attemptId') VIRTUAL,
    FOREIGN KEY (task_id, assigned_attempt) REFERENCES attempts (task_id, attempt_id) DEFERRABLE INITIALLY DEFERRED
  ) STRICT;

  CREATE INDEX current_tasks ON tasks (created, task_id) WHERE status <> 'closed';
  CREATE INDEX closed_tasks ON tasks (created, task_id) WHERE status = 'closed';

  CREATE TABLE attempts (
    task_id TEXT NOT NULL REFERENCES tasks (task_id),
    attempt_id TEXT NOT NULL,
    record TEXT NOT NULL,
    revision INTEGER GENERATED ALWAYS AS (record ->> '$.revision') VIRTUAL NOT NULL,
    runner_id TEXT GENERATED ALWAYS AS (record ->> '$.runnerId') VIRTUAL NOT NULL,
    status TEXT GENERATED ALWAYS AS (record ->> '$.state.kind') VIRTUAL NOT NULL,
    PRIMARY KEY (task_id, attempt_id)
  ) STRICT;

  CREATE UNIQUE INDEX one_active_attempt ON attempts (task_id) WHERE status <> 'finished';
  CREATE INDEX reservations_by_runner ON attempts (runner_id, task_id, attempt_id) WHERE status <> 'finished';

  CREATE TABLE questions (
    task_id TEXT NOT NULL REFERENCES tasks (task_id),
    question_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    record TEXT NOT NULL,
    status TEXT GENERATED ALWAYS AS (record ->> '$.state.kind') VIRTUAL NOT NULL,
    attempt_id TEXT GENERATED ALWAYS AS (record ->> '$.attemptId') VIRTUAL,
    PRIMARY KEY (task_id, question_id, revision),
    FOREIGN KEY (task_id, attempt_id) REFERENCES attempts (task_id, attempt_id)
  ) STRICT;

  CREATE UNIQUE INDEX open_questions ON questions (task_id, question_id) WHERE status = 'open';

  CREATE TABLE commands (
    command_id TEXT PRIMARY KEY,
    record TEXT NOT NULL,
    result TEXT,
    task_id TEXT GENERATED ALWAYS AS (record ->> '$.key.taskId') VIRTUAL NOT NULL REFERENCES tasks (task_id),
    attempt_id TEXT GENERATED ALWAYS AS (record ->> '$.key.attemptId') VIRTUAL,
    FOREIGN KEY (task_id, attempt_id) REFERENCES attempts (task_id, attempt_id)
  ) STRICT;

  CREATE INDEX pending_commands ON commands (command_id) WHERE result IS NULL;
  CREATE INDEX uncertain_commands ON commands (command_id) WHERE result ->> '$.outcome.status' = 'unknown';

  CREATE TABLE observations (
    kind TEXT NOT NULL,
    object_id TEXT NOT NULL,
    record TEXT NOT NULL,
    observed_at INTEGER GENERATED ALWAYS AS (record ->> '$.reading.observedAt') VIRTUAL,
    checked_at INTEGER NOT NULL CHECK (checked_at >= 0),
    PRIMARY KEY (kind, object_id)
  ) STRICT;
`

const importSchema = `
  CREATE TABLE legacy_import (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    source_hash TEXT NOT NULL
  ) STRICT;

  CREATE TABLE legacy_task_details (
    task_id TEXT PRIMARY KEY REFERENCES tasks (task_id),
    details TEXT NOT NULL CHECK (json_valid(details))
  ) STRICT;

  CREATE TABLE project_task_numbers (
    project TEXT PRIMARY KEY,
    next_number INTEGER NOT NULL CHECK (next_number >= 1)
  ) STRICT;
`

const readVersion = (db: Database): StoreResult<number | undefined> =>
  Result.map(
    sqlite(() => db.query<{ user_version: number }, []>("PRAGMA user_version").get()),
    (row) => row?.user_version
  )

const migrate = (db: Database): StoreResult<void> =>
  Result.gen(function*() {
    const found = yield* readVersion(db)
    if (found === schemaVersion) return
    if (found !== 0 && found !== 1) return yield* refuse("Unsupported dispatcher schema version: " + String(found))
    yield* sqlite(() => {
      if (found === 0) {
        db.run(schema)
        db.query("INSERT INTO dispatch_home (singleton, home_id) VALUES (1, ?)").run(crypto.randomUUID())
      }
      db.run(importSchema)
      db.run(cliSchema)
      db.run(`PRAGMA user_version = ${schemaVersion}`)
    })
  })

export const createDispatchSchema = (db: Database): StoreResult<string> =>
  Result.gen(function*() {
    yield* sqlite(() => db.run("PRAGMA busy_timeout = 5000"))
    const wal = yield* sqlite(() => db.query<{ journal_mode: string }, []>("PRAGMA journal_mode = WAL").get())
    if (wal?.journal_mode !== "wal") return yield* refuse("Dispatcher state requires a local SQLite database in WAL mode")
    yield* sqlite(() => {
      db.run("PRAGMA foreign_keys = ON")
      db.run("PRAGMA synchronous = FULL")
    })
    if ((yield* readVersion(db)) !== schemaVersion) yield* immediateTransaction(db, () => migrate(db))
    yield* migrateReviewLookup(db)
    const home = yield* sqlite(() =>
      db.query<{ home_id: string }, []>("SELECT home_id FROM dispatch_home WHERE singleton = 1").get()
    )
    if (home === null) return yield* refuse("Dispatcher database has no home ID")
    return home.home_id
  })
