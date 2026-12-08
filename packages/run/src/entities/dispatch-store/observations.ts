import type { Database } from "bun:sqlite"
import { Result, Schema } from "effect"
import { AdapterResponseV1, EpochMilliseconds, ObservationV1 } from "../../shared/dispatch-contract/index"
import { recordResult } from "./outbox"
import { decodeOne, decoderOf, savepoint, sqlite, type StoreResult } from "./result"

type Observation = typeof ObservationV1.Type
type ObservationRef = Pick<Observation, "kind" | "objectId">

const responseOf = decoderOf(AdapterResponseV1)
const checkTimeOf = decoderOf(EpochMilliseconds)
const readObservation = decoderOf(Schema.fromJsonString(ObservationV1))

export interface ObservationReads {
  readonly getObservation: (ref: ObservationRef) => StoreResult<Observation | null>
}

export interface ObservationWrites {
  readonly recordAdapterResponse: (input: typeof AdapterResponseV1.Type, checkedAt: number) => StoreResult<void>
}

export const observationRecords = (db: Database): ObservationReads => ({
  getObservation: (ref) =>
    Result.flatMap(
      sqlite(() =>
        db.query<{ record: string }, [string, string]>("SELECT record FROM observations WHERE kind = ? AND object_id = ?")
          .get(ref.kind, ref.objectId)
      ),
      (row) => decodeOne(row, readObservation)
    )
})

export const observationWrites = (
  db: Database,
  homeId: string,
  requireTransaction: () => StoreResult<void>
): ObservationWrites => ({
  recordAdapterResponse: (input, checkedAt) =>
    Result.gen(function*() {
      yield* requireTransaction()
      const response = yield* responseOf(input)
      const checkTime = yield* checkTimeOf(checkedAt)
      yield* savepoint(db, () =>
        Result.gen(function*() {
          for (const observation of response.observations) {
            yield* sqlite(() =>
              db.query(`
                INSERT INTO observations (kind, object_id, record, checked_at) VALUES (?, ?, ?, ?)
                ON CONFLICT (kind, object_id) DO UPDATE SET record = excluded.record, checked_at = excluded.checked_at
                WHERE excluded.checked_at >= observations.checked_at
              `).run(observation.kind, observation.objectId, JSON.stringify(observation), checkTime)
            )
          }
          for (const result of response.results) yield* recordResult(db, homeId, result)
        }))
    })
})
