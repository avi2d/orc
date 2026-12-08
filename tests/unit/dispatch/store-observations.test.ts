import { Database } from "bun:sqlite"
import { afterEach, expect, test } from "bun:test"
import { rmSync } from "node:fs"
import { join } from "node:path"
import { DISPATCH_DB_FILENAME, type DispatchStore } from "../../../packages/run/src/entities/dispatch-store/index"
import type { ObservationV1 } from "../../../packages/run/src/shared/dispatch-contract/index"
import { newHome, openStore } from "./store-fixture"

const homes: string[] = []
const makeHome = () => {
  const home = newHome()
  homes.push(home)
  return home
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

const observationFor = (reading: typeof ObservationV1.Type.reading): typeof ObservationV1.Type => ({
  schema: "orc.observation.v1", kind: "queue", objectId: "job/314", reading
})

const record = (store: DispatchStore, reading: typeof ObservationV1.Type.reading, checkedAt: number) => {
  store.transaction((tx) => {
    tx.recordAdapterResponse({
      schema: "orc.adapter.response.v1", observations: [observationFor(reading)], results: []
    }, checkedAt)
  })
}

test("delayed fresh and stale responses cannot overwrite newer unknown or unsupported checks after reopen", async () => {
  for (const status of ["unknown", "unsupported"] as const) {
    for (const delayed of ["fresh", "stale"] as const) {
      const home = makeHome()
      const store = await openStore(home)
      const missing = { status, reason: "No reading available" }
      try {
        record(store, { status: "fresh", observedAt: 30, value: "queued" }, 30)
        record(store, missing, 40)
      } finally {
        store.close()
      }

      const reopened = await openStore(home)
      try {
        record(reopened, { status: delayed, observedAt: 5, value: "waiting" }, 5)
        expect(reopened.getObservation(observationFor(missing))).toEqual(observationFor(missing))
        const fresh = { status: "fresh", observedAt: 50, value: "running" } as const
        record(reopened, fresh, 50)
        expect(reopened.getObservation(observationFor(fresh))).toEqual(observationFor(fresh))
      } finally {
        reopened.close()
      }
    }
  }
})

test("data timestamps cannot override check-time ordering for fresh or stale readings", async () => {
  for (const status of ["fresh", "stale"] as const) {
    const store = await openStore(makeHome())
    try {
      record(store, { status, observedAt: 90, value: "previous" }, 30)
      const latest = { status, observedAt: 5, value: "latest check" }
      record(store, latest, 40)
      expect(store.getObservation(observationFor(latest))).toEqual(observationFor(latest))
      record(store, { status, observedAt: 100, value: "delayed check" }, 35)
      expect(store.getObservation(observationFor(latest))).toEqual(observationFor(latest))
    } finally {
      store.close()
    }
  }
})

test("delayed unknown and unsupported responses cannot erase a newer timed reading", async () => {
  for (const status of ["unknown", "unsupported"] as const) {
    const home = makeHome()
    const store = await openStore(home)
    const db = new Database(join(home, DISPATCH_DB_FILENAME), { readonly: true })
    try {
      const latest = { status: "fresh", observedAt: 5, value: "latest check" } as const
      record(store, latest, 40)
      record(store, { status, reason: "Delayed check" }, 30)
      expect(store.getObservation(observationFor(latest))).toEqual(observationFor(latest))
      record(store, { status, reason: "New check" }, 50)
      expect(store.getObservation(observationFor(latest))).toEqual(observationFor({ status, reason: "New check" }))
      expect(db.query("SELECT checked_at, observed_at FROM observations").get()).toEqual({
        checked_at: 50, observed_at: null
      })
    } finally {
      db.close()
      store.close()
    }
  }
})

test("invalid check times cannot persist an observation", async () => {
  const store = await openStore(makeHome())
  const reading = { status: "fresh", observedAt: 30, value: "queued" } as const
  try {
    for (const checkedAt of [-1, 1.5, NaN, Infinity]) {
      expect(() => record(store, reading, checkedAt)).toThrow()
      expect(store.getObservation(observationFor(reading))).toBeNull()
    }
  } finally {
    store.close()
  }
})
