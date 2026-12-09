import { Database } from "bun:sqlite"
import { Data, Effect, FileSystem, Path, Result } from "effect"
import type { PlatformError } from "effect/PlatformError"
import { type AttemptReads, attemptRecords, type AttemptWrites, attemptWrites } from "./attempts"
import { type CliReads, cliRecords, type CliWrites, cliWrites } from "./cli-records"
import { type ObservationReads, observationRecords, type ObservationWrites, observationWrites } from "./observations"
import { applyLegacySnapshot, type LegacySnapshot } from "./legacy-import"
import { type CommandReads, commandRecords, type CommandWrites, commandWrites } from "./outbox"
import { immediateTransaction, refuse, sqlite, type StoreResult } from "./result"
import { taskRecords, type TaskReads, taskWrites, type TaskWrites } from "./records"
import { type ReviewReads, reviewRecords } from "./reviews"
import { createDispatchSchema, readDispatchHomeId } from "./schema"

export const DISPATCH_DB_FILENAME = "dispatch.sqlite"

export { DispatchStoreError, type StoreResult } from "./result"
export type { QuestionRecord, TaskRecord } from "./records"
export type { LegacySnapshot } from "./legacy-import"
export { QuestionDisplay, TaskDisplay } from "./cli-schema"

type DispatchReads = TaskReads & AttemptReads & CommandReads & ObservationReads & ReviewReads & CliReads

export type DispatchTransaction = DispatchReads & TaskWrites & AttemptWrites & CommandWrites & ObservationWrites & CliWrites

export type DispatchStore = DispatchReads & {
  readonly homeId: string
  readonly importLegacySnapshot: (snapshot: LegacySnapshot) => StoreResult<void>
  readonly transaction: <A>(write: (tx: DispatchTransaction) => StoreResult<A>) => StoreResult<A>
  readonly close: () => void
}

const storeOver = (db: Database, homeId: string): DispatchStore => {
  const reads: DispatchReads = {
    ...taskRecords(db, homeId),
    ...cliRecords(db, homeId),
    ...attemptRecords(db, homeId),
    ...commandRecords(db, homeId),
    ...observationRecords(db),
    ...reviewRecords(db, homeId)
  }
  return {
    ...reads,
    homeId,
    importLegacySnapshot: (snapshot) => applyLegacySnapshot(db, homeId, snapshot),
    transaction: (write) =>
      immediateTransaction(db, (requireTransaction) =>
        write({
          ...reads,
          ...taskWrites(db, homeId, requireTransaction),
          ...cliWrites(db, homeId, requireTransaction),
          ...attemptWrites(db, homeId, requireTransaction),
          ...commandWrites(db, homeId, requireTransaction),
          ...observationWrites(db, homeId, requireTransaction)
        })),
    close: () => db.close()
  }
}

const checkHomeId = (db: Database, expected: string): StoreResult<void> =>
  Result.flatMap(readDispatchHomeId(db), (found) =>
    found === expected ? Result.void : refuse("dispatch.sqlite does not belong to this switched home"))

const openStore = (filename: string, expectedHomeId: string | null): StoreResult<DispatchStore> =>
  Result.flatMap(
    // Without readwrite, Bun 1.4.3 defaults to creating the file even when create is false.
    sqlite(() => new Database(filename, { readwrite: true, create: expectedHomeId === null, strict: true })),
    (db) => {
      const homeId = Result.gen(function*() {
        if (expectedHomeId !== null) yield* checkHomeId(db, expectedHomeId)
        return yield* createDispatchSchema(db)
      })
      if (Result.isFailure(homeId)) db.close()
      return Result.map(homeId, (id) => storeOver(db, id))
    }
  )

export class OpenDispatchStoreError extends Data.TaggedError("OpenDispatchStoreError")<{
  readonly cause: unknown
}> {}

export const openDispatchStore = Effect.fnUntraced(function*(home: string, expectedHomeId: string | null = null): Effect.fn.Return<
  DispatchStore,
  OpenDispatchStoreError | PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  yield* fs.makeDirectory(home, { recursive: true })
  return yield* Effect.fromResult(
    Result.mapError(openStore(path.join(home, DISPATCH_DB_FILENAME), expectedHomeId), (cause) => new OpenDispatchStoreError({ cause }))
  )
})
