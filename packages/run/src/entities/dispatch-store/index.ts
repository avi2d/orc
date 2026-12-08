import { Database } from "bun:sqlite"
import { Data, Effect, FileSystem, Path } from "effect"
import type { PlatformError } from "effect/PlatformError"
import { attemptRecords, attemptWrites } from "./attempts"
import { observationRecords, observationWrites } from "./observations"
import { commandRecords, commandWrites } from "./outbox"
import { taskRecords, taskWrites } from "./records"
import { createDispatchSchema, DispatchStoreError } from "./schema"
import { taskNumberRecords, taskNumberWrites } from "./task-numbers"

export const DISPATCH_DB_FILENAME = "dispatch.sqlite"

export { DispatchStoreError } from "./schema"
export type { QuestionRecord, QuestionRef, TaskRecord, TaskRef } from "./records"

export type { AttemptRecord, AttemptRef } from "./attempts"

type DispatchReads =
  & ReturnType<typeof taskRecords>
  & ReturnType<typeof attemptRecords>
  & ReturnType<typeof commandRecords>
  & ReturnType<typeof observationRecords>
  & ReturnType<typeof taskNumberRecords>

type DispatchTransaction =
  & DispatchReads
  & ReturnType<typeof taskWrites>
  & ReturnType<typeof attemptWrites>
  & ReturnType<typeof commandWrites>
  & ReturnType<typeof observationWrites>
  & ReturnType<typeof taskNumberWrites>

export type DispatchStore = DispatchReads & {
  readonly homeId: string
  readonly transaction: (write: (tx: DispatchTransaction) => undefined) => void
  readonly close: () => void
}

const openStore = (filename: string): DispatchStore => {
  const db = new Database(filename, { create: true, strict: true })
  try {
    const homeId = createDispatchSchema(db)
    const reads = {
      ...taskRecords(db, homeId),
      ...attemptRecords(db, homeId),
      ...commandRecords(db, homeId),
      ...observationRecords(db),
      ...taskNumberRecords(db)
    }
    return {
      ...reads,
      homeId,
      transaction: (write) => {
        if (db.inTransaction) throw new DispatchStoreError({ message: "Dispatcher transactions cannot be nested" })
        db.transaction(() => {
          let active = true
          const requireTransaction = () => {
            if (!active || !db.inTransaction) throw new DispatchStoreError({ message: "Dispatcher transaction has ended" })
          }
          try {
            const result = write({
              ...reads,
              ...taskWrites(db, homeId, requireTransaction),
              ...attemptWrites(db, homeId, requireTransaction),
              ...commandWrites(db, homeId, requireTransaction),
              ...observationWrites(db, homeId, requireTransaction),
              ...taskNumberWrites(db, requireTransaction)
            })
            if (result !== undefined) throw new DispatchStoreError({ message: "Dispatcher transactions must be synchronous" })
          } finally {
            active = false
          }
        }).immediate()
      },
      close: () => db.close()
    }
  } catch (error) {
    db.close()
    throw error
  }
}

export class OpenDispatchStoreError extends Data.TaggedError("OpenDispatchStoreError")<{
  readonly cause: unknown
}> {}

export const openDispatchStore = Effect.fnUntraced(function*(home: string): Effect.fn.Return<
  DispatchStore,
  OpenDispatchStoreError | PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  yield* fs.makeDirectory(home, { recursive: true })
  return yield* Effect.try({
    try: () => openStore(path.join(home, DISPATCH_DB_FILENAME)),
    catch: (cause) => new OpenDispatchStoreError({ cause })
  })
})
