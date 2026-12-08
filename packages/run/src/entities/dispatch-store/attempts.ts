import type { Database } from "bun:sqlite"
import { Schema } from "effect"
import { AttemptV1 } from "../../shared/dispatch-contract/index"
import { requireHome, strictFields } from "./records"
import { DispatchStoreError } from "./schema"

export type AttemptRecord = typeof AttemptV1.Type
export type AttemptRef = Pick<AttemptRecord, "homeId" | "taskId" | "attemptId">

type RecordRow = { record: string }

const attemptOf = Schema.decodeUnknownSync(AttemptV1, strictFields)
const readAttempt = Schema.decodeUnknownSync(Schema.fromJsonString(AttemptV1), strictFields)

export const attemptRecords = (db: Database, homeId: string) => ({
  getAttempt: (ref: AttemptRef): AttemptRecord | null => {
    requireHome(homeId, ref)
    const row = db.query<RecordRow, [string, string]>("SELECT record FROM attempts WHERE task_id = ? AND attempt_id = ?")
      .get(ref.taskId, ref.attemptId)
    return row === null ? null : readAttempt(row.record)
  },
  listReservations: (runnerId: string): ReadonlyArray<AttemptRecord> =>
    db.query<RecordRow, [string]>(`
      SELECT record FROM attempts WHERE runner_id = ? AND status <> 'finished' ORDER BY task_id, attempt_id
    `).all(runnerId).map(({ record }) => readAttempt(record))
})

export const attemptWrites = (db: Database, homeId: string, requireTransaction: () => void) => ({
  insertAttempt: (input: AttemptRecord): void => {
    requireTransaction()
    const attempt = attemptOf(input)
    requireHome(homeId, attempt)
    db.query("INSERT INTO attempts (task_id, attempt_id, record) VALUES (?, ?, ?)")
      .run(attempt.taskId, attempt.attemptId, JSON.stringify(attempt))
  },
  updateAttempt: (expectedRevision: number, input: AttemptRecord): void => {
    requireTransaction()
    const attempt = attemptOf(input)
    requireHome(homeId, attempt)
    if (attempt.revision !== expectedRevision + 1) {
      throw new DispatchStoreError({ message: "Attempt revision must advance by one" })
    }
    const { changes } = db.query(`
      UPDATE attempts SET record = ? WHERE task_id = ? AND attempt_id = ? AND revision = ? AND runner_id = ?
    `).run(JSON.stringify(attempt), attempt.taskId, attempt.attemptId, expectedRevision, attempt.runnerId)
    if (changes !== 1) throw new DispatchStoreError({ message: "Attempt changed: " + attempt.attemptId })
  }
})
