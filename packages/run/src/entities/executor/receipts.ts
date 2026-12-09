import { Clock, Effect, Schema } from "effect"
import type { Database } from "bun:sqlite"
import type { RunnerError } from "../../shared/process/index"
import { decoder, type Executor, sql } from "./database"
import { type AttemptKey, attemptObjectId, branchFor, type QueueInput } from "./identity"

const Finished = Schema.Literals(["succeeded", "failed", "stopped"])

const Receipt = Schema.Struct({
  id: Schema.String,
  home_id: Schema.String,
  action: Schema.String,
  project: Schema.String,
  branch: Schema.String,
  input: Schema.String,
  queue_id: Schema.NullOr(Schema.String),
  started: Schema.Literals([0, 1]),
  started_at: Schema.NullOr(Schema.String),
  outcome: Schema.NullOr(Finished),
  observed_at: Schema.NullOr(Schema.Int)
})

type Receipt = typeof Receipt.Type
const decodeReceipt = decoder(Schema.NullOr(Receipt))
const decodeNewReceipt = decoder(Receipt)

const receiptFor = (db: Database, id: string): Receipt | null =>
  decodeReceipt(db.query("SELECT * FROM attempts WHERE id = ?").get(id))

export const attemptById = (db: Database, id: string): Effect.Effect<Receipt | null, RunnerError> =>
  sql("read the attempt", () => receiptFor(db, id))

type Reservation =
  | { readonly kind: "new" | "recorded"; readonly receipt: Receipt }
  | { readonly kind: "rejected"; readonly reason: string }

const ActiveCount = Schema.Struct({ used: Schema.Int, home: Schema.Int, task: Schema.Int })
const decodeCount = decoder(ActiveCount)

export const reserveAttempt = (executor: Executor, key: AttemptKey, input: QueueInput, project: string | null): Effect.Effect<Reservation, RunnerError> =>
  sql("reserve the attempt", () => executor.db.transaction((): Reservation => {
    const { db, machine } = executor
    const id = attemptObjectId(key)
    const encoded = JSON.stringify(input)
    const existing = receiptFor(db, id)
    if (existing !== null) {
      return existing.action === key.action && existing.input === encoded
        ? { kind: "recorded", receipt: existing }
        : { kind: "rejected", reason: "The attempt already has a different enqueue command" }
    }
    const home = Object.hasOwn(machine.homes, key.homeId) ? machine.homes[key.homeId] : undefined
    if (home === undefined) {
      return { kind: "rejected", reason: "The runner does not serve this home" }
    }
    if (project === null) {
      return { kind: "rejected", reason: "The executor cannot resolve the checkout" }
    }
    const active = decodeCount(db.query(`
      SELECT COUNT(*) AS used, COUNT(CASE WHEN home_id = $home THEN 1 END) AS home,
        COUNT(CASE WHEN home_id = $home AND task_id = $task THEN 1 END) AS task
      FROM attempts WHERE outcome IS NULL
    `).get({ $home: key.homeId, $task: key.taskId }))
    if (active.task > 0 || active.used >= machine.slots || active.home >= home.slots) {
      return { kind: "rejected", reason: "No slot is available for this attempt" }
    }
    const branch = branchFor(key)
    const row = db.query("INSERT INTO attempts (id, home_id, task_id, action, project, branch, input) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *")
      .get(id, key.homeId, key.taskId, key.action, project, branch, encoded)
    return { kind: "new", receipt: decodeNewReceipt(row) }
  }).immediate())

export const markQueued = (db: Database, id: string, queueId: string): Effect.Effect<void, RunnerError> =>
  sql("record Pueue acceptance", () => {
    db.query("UPDATE attempts SET queue_id = ? WHERE id = ? AND queue_id IS NULL").run(queueId, id)
  })

export const claimLaunch = (db: Database, id: string): Effect.Effect<boolean, RunnerError> =>
  Clock.currentTimeMillis.pipe(Effect.flatMap((now) => sql("claim launch", () =>
    db.query("UPDATE attempts SET started = 1, started_at = ? WHERE id = ? AND started = 0 AND outcome IS NULL")
      .run(new Date(now).toISOString(), id).changes === 1)))

export const finishAttempt = (db: Database, id: string, outcome: typeof Finished.Type, now: number): Effect.Effect<void, RunnerError> =>
  sql("finish the attempt", () => {
    db.query("UPDATE attempts SET outcome = ?, observed_at = ? WHERE id = ? AND outcome IS NULL").run(outcome, now, id)
  })

const decodeActive = decoder(Schema.Array(Receipt))

export const activeAttempts = (db: Database): Effect.Effect<ReadonlyArray<Receipt>, RunnerError> =>
  sql("read active attempts", () => decodeActive(db.query("SELECT * FROM attempts WHERE outcome IS NULL").all()))
