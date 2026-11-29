import { Database } from "bun:sqlite"
import { Effect, Schema } from "effect"
import { OrcRunError } from "../../shared/lib/index"
import { historyFailure, RUN_HISTORY_SCHEMA_VERSION, sqlite } from "./run-history"

const decodeVersion = Schema.decodeUnknownEffect(Schema.Struct({ user_version: Schema.Int }))

export const withCleanupHistory = <A, E, R>(
  file: string,
  apply: boolean,
  use: (db: Database) => Effect.Effect<A, E, R>
): Effect.Effect<A, E | OrcRunError, R> =>
  Effect.acquireUseRelease(
    sqlite(() => new Database(file, apply ? { readwrite: true, create: false } : { readonly: true })).pipe(Effect.mapError((error) => historyFailure("open", error))),
    (db) => Effect.gen(function*() {
      const version = yield* sqlite(() => db.query("PRAGMA user_version").get()).pipe(
        Effect.flatMap(decodeVersion),
        Effect.mapError((error) => historyFailure("read", error))
      )
      if (version.user_version !== RUN_HISTORY_SCHEMA_VERSION) {
        return yield* new OrcRunError({ message: "orc runs cleanup: run orc runs to bring the history schema up to date" })
      }
      return yield* use(db)
    }),
    (db) => Effect.sync(() => db.close())
  )

export const stopStaleRuns = (db: Database, ids: ReadonlyArray<string>, at: string): Effect.Effect<void, OrcRunError> =>
  sqlite(() => db.transaction(() => {
    const stop = db.query("UPDATE runs SET status = 'stopped', ended = COALESCE(ended, ?), end_reason = COALESCE(end_reason, 'orc runs cleanup found no live run') WHERE id = ? AND status = 'running'")
    for (const id of ids) stop.run(at, id)
  }).immediate()).pipe(Effect.mapError((error) => historyFailure("update", error)))

const childTables = ["evidence", "signals", "scores"] as const

export const deleteTerminalRuns = (db: Database, ids: ReadonlyArray<string>): Effect.Effect<void, OrcRunError> =>
  sqlite(() => db.transaction(() => {
    const isTerminal = db.query("SELECT id FROM runs WHERE id = ? AND status IN ('succeeded', 'failed', 'stopped')")
    const live = ids.find((id) => isTerminal.get(id) === null)
    if (live !== undefined) return live
    const deleteSteps = db.query("DELETE FROM steps WHERE run_id = ?")
    const deleteRuns = db.query("DELETE FROM runs WHERE id = ?")
    const deleteChildren = childTables.map((table) => db.query("DELETE FROM " + table + " WHERE step_id IN (SELECT id FROM steps WHERE run_id = ?)"))
    for (const id of ids) {
      for (const query of deleteChildren) query.run(id)
      deleteSteps.run(id)
      deleteRuns.run(id)
    }
    return null
  }).immediate()).pipe(
    Effect.mapError((error) => historyFailure("clean", error)),
    Effect.flatMap((live) => live === null ? Effect.void : Effect.fail(historyFailure("clean", new Error("run " + live + " is no longer a terminal run"))))
  )
