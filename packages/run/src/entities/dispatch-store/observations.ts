import type { Database } from "bun:sqlite"
import { Schema } from "effect"
import { AdapterResponseV1, EpochMilliseconds, ObservationV1 } from "../../shared/dispatch-contract/index"
import { recordResult } from "./outbox"
import { strictFields } from "./records"

type Observation = typeof ObservationV1.Type
type ObservationRef = Pick<Observation, "kind" | "objectId">

const responseOf = Schema.decodeUnknownSync(AdapterResponseV1, strictFields)
const checkTimeOf = Schema.decodeUnknownSync(EpochMilliseconds)
const readObservation = Schema.decodeUnknownSync(Schema.fromJsonString(ObservationV1), strictFields)

export const observationRecords = (db: Database) => ({
  getObservation: (ref: ObservationRef): Observation | null => {
    const row = db.query<{ record: string }, [string, string]>(
      "SELECT record FROM observations WHERE kind = ? AND object_id = ?"
    ).get(ref.kind, ref.objectId)
    return row === null ? null : readObservation(row.record)
  }
})

export const observationWrites = (db: Database, homeId: string, requireTransaction: () => void) => ({
  recordAdapterResponse: (input: typeof AdapterResponseV1.Type, checkedAt: number): void => {
    requireTransaction()
    const response = responseOf(input)
    const checkTime = checkTimeOf(checkedAt)
    db.transaction(() => {
      for (const observation of response.observations) {
        db.query(`
          INSERT INTO observations (kind, object_id, record, checked_at) VALUES (?, ?, ?, ?)
          ON CONFLICT (kind, object_id) DO UPDATE SET record = excluded.record, checked_at = excluded.checked_at
          WHERE excluded.checked_at >= observations.checked_at
        `).run(observation.kind, observation.objectId, JSON.stringify(observation), checkTime)
      }
      for (const result of response.results) recordResult(db, homeId, result)
    })()
  }
})
