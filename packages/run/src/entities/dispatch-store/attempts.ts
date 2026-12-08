import type { Database } from "bun:sqlite"
import { Result, Schema } from "effect"
import { AttemptV1 } from "../../shared/dispatch-contract/index"
import { decodeAll, decodeOne, decoderOf, refuse, requireHome, sqlite, type StoreResult } from "./result"

type AttemptRecord = typeof AttemptV1.Type
type AttemptRef = Pick<AttemptRecord, "homeId" | "taskId" | "attemptId">

type RecordRow = { record: string }

const attemptOf = decoderOf(AttemptV1)
const readAttempt = decoderOf(Schema.fromJsonString(AttemptV1))

export interface AttemptReads {
  readonly getAttempt: (ref: AttemptRef) => StoreResult<AttemptRecord | null>
  readonly listReservations: (runnerId: string) => StoreResult<ReadonlyArray<AttemptRecord>>
}

export interface AttemptWrites {
  readonly insertAttempt: (input: AttemptRecord) => StoreResult<void>
  readonly updateAttempt: (expectedRevision: number, input: AttemptRecord) => StoreResult<void>
}

export const attemptRecords = (db: Database, homeId: string): AttemptReads => ({
  getAttempt: (ref) =>
    Result.gen(function*() {
      yield* requireHome(homeId, ref)
      const row = yield* sqlite(() =>
        db.query<RecordRow, [string, string]>("SELECT record FROM attempts WHERE task_id = ? AND attempt_id = ?")
          .get(ref.taskId, ref.attemptId)
      )
      return yield* decodeOne(row, readAttempt)
    }),
  listReservations: (runnerId) =>
    Result.flatMap(
      sqlite(() =>
        db.query<RecordRow, [string]>(`
          SELECT record FROM attempts WHERE runner_id = ? AND status <> 'finished' ORDER BY task_id, attempt_id
        `).all(runnerId)
      ),
      (rows) => decodeAll(rows, readAttempt)
    )
})

export const attemptWrites = (db: Database, homeId: string, requireTransaction: () => StoreResult<void>): AttemptWrites => ({
  insertAttempt: (input) =>
    Result.gen(function*() {
      yield* requireTransaction()
      const attempt = yield* attemptOf(input)
      yield* requireHome(homeId, attempt)
      yield* sqlite(() =>
        db.query("INSERT INTO attempts (task_id, attempt_id, record) VALUES (?, ?, ?)")
          .run(attempt.taskId, attempt.attemptId, JSON.stringify(attempt))
      )
    }),
  updateAttempt: (expectedRevision, input) =>
    Result.gen(function*() {
      yield* requireTransaction()
      const attempt = yield* attemptOf(input)
      yield* requireHome(homeId, attempt)
      if (attempt.revision !== expectedRevision + 1) return yield* refuse("Attempt revision must advance by one")
      const { changes } = yield* sqlite(() =>
        db.query(`
          UPDATE attempts SET record = ? WHERE task_id = ? AND attempt_id = ? AND revision = ? AND runner_id = ?
        `).run(JSON.stringify(attempt), attempt.taskId, attempt.attemptId, expectedRevision, attempt.runnerId)
      )
      if (changes !== 1) return yield* refuse("Attempt changed: " + attempt.attemptId)
    })
})
