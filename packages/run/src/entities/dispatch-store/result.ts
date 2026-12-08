import type { Database } from "bun:sqlite"
import { Data, Result, Schema } from "effect"

export class DispatchStoreError extends Data.TaggedError("DispatchStoreError")<{
  readonly message: string
}> {}

export type StoreResult<A> = Result.Result<A, DispatchStoreError>

const strictFields = { onExcessProperty: "error" } as const

export const refuse = (message: string): StoreResult<never> => Result.fail(new DispatchStoreError({ message }))

export const sqlite = <A>(use: () => A): StoreResult<A> =>
  Result.try({
    try: use,
    catch: (cause) => new DispatchStoreError({ message: cause instanceof Error ? cause.message : String(cause) })
  })

export const decoderOf = <A>(schema: Schema.ConstraintDecoder<A>): (input: unknown) => StoreResult<A> => {
  const decode = Schema.decodeUnknownResult(schema, strictFields)
  return (input) => Result.mapError(decode(input), (error) => new DispatchStoreError({ message: error.message }))
}

export const decodeOne = <A>(
  row: { readonly record: string } | null,
  read: (record: string) => StoreResult<A>
): StoreResult<A | null> => row === null ? Result.succeed(null) : read(row.record)

export const decodeAll = <A>(
  rows: ReadonlyArray<{ readonly record: string }>,
  read: (record: string) => StoreResult<A>
): StoreResult<ReadonlyArray<A>> => Result.all(rows.map(({ record }) => read(record)))

export const requireHome = (homeId: string, ref: { readonly homeId: string }): StoreResult<void> =>
  ref.homeId === homeId ? Result.void : refuse("Record belongs to another dispatcher home")

const runOpen = <A>(db: Database, write: (requireOpen: () => StoreResult<void>) => StoreResult<A>): StoreResult<A> => {
  let active = true
  try {
    const written = write(() => active && db.inTransaction ? Result.void : refuse("Dispatcher transaction has ended"))
    active = false
    return Result.flatMap(written, (value) => Result.map(sqlite(() => db.run("COMMIT")), () => value))
  } finally {
    active = false
    if (db.inTransaction) sqlite(() => db.run("ROLLBACK"))
  }
}

export const immediateTransaction = <A>(
  db: Database,
  write: (requireOpen: () => StoreResult<void>) => StoreResult<A>
): StoreResult<A> =>
  db.inTransaction
    ? refuse("Dispatcher transactions cannot be nested")
    : Result.flatMap(sqlite(() => db.run("BEGIN IMMEDIATE")), () => runOpen(db, write))

export const savepoint = <A>(db: Database, write: () => StoreResult<A>): StoreResult<A> =>
  Result.flatMap(sqlite(() => db.run("SAVEPOINT write_group")), () => {
    const written = write()
    const close = Result.isSuccess(written) ? "RELEASE write_group" : "ROLLBACK TO write_group; RELEASE write_group"
    return Result.flatMap(sqlite(() => db.run(close)), () => written)
  })
