import { Console, Effect, FileSystem, Option, type Path } from "effect"
import { backlogRoot } from "../entities/backlog/index"
import { OpenDispatchStoreError, openDispatchStore } from "../entities/dispatch-store/index"
import { importLegacyBacklog } from "../features/importing-backlog/index"
import { withHomeActivity } from "../shared/lib/index"

const markerPath = (home: string) => home + "/dispatch.active"

export const switchedHomeId = Effect.fnUntraced(function*(home: string) {
  const fs = yield* FileSystem.FileSystem
  const file = markerPath(home)
  const info = yield* fs.lstat(file).pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)))
  if (info === null) return null
  if (info.type !== "File") return yield* Effect.fail(file + " is not a regular file")
  const homeId = (yield* fs.readFileString(file)).trim()
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(homeId)) return yield* Effect.fail(file + " has no valid home ID")
  return homeId
}, Effect.mapError((error) => typeof error === "string" ? error : error.message))

export const withDispatchActivity = <A, R>(home: string, mode: "shared" | "exclusive", use: Effect.Effect<A, string, R>): Effect.Effect<A, string, R | FileSystem.FileSystem> =>
  withHomeActivity(home, "dispatch", mode, use).pipe(
    Effect.mapError((error) => typeof error === "string" ? error : error.message),
    Effect.flatMap(Option.match({
      onNone: () => Effect.fail("Backlog activity is locked; finish the current migration or stop the active writers"),
      onSome: Effect.succeed
    }))
  )

const activate = Effect.fnUntraced(function*(home: string, homeId: string) {
  const fs = yield* FileSystem.FileSystem
  const marker = markerPath(home)
  const scratch = marker + "." + crypto.randomUUID() + ".tmp"
  yield* Effect.gen(function*() {
    yield* Effect.scoped(Effect.gen(function*() {
      const handle = yield* fs.open(scratch, { flag: "wx", mode: 0o600 })
      yield* handle.writeAll(new TextEncoder().encode(homeId + "\n"))
      yield* handle.sync
    }))
    yield* fs.rename(scratch, marker)
    if (process.platform !== "win32") {
      yield* fs.open(home, { flag: "r" }).pipe(Effect.flatMap((dir) => dir.sync), Effect.scoped)
    }
  }).pipe(
    Effect.ensuring(fs.remove(scratch, { force: true }).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(undefined)))),
    Effect.mapError((error) => "Cannot confirm SQLite activation: " + error.message)
  )
}, Effect.uninterruptible)

export const migrateBacklog = (home: string, options: { readonly activate: boolean; readonly json: boolean }): Effect.Effect<void, string, FileSystem.FileSystem | Path.Path> =>
  withDispatchActivity(home, "exclusive", Effect.gen(function*() {
    if ((yield* switchedHomeId(home)) !== null) return yield* Effect.fail("This home already uses SQLite; the legacy backlog is read-only")
    const { report, homeId } = yield* Effect.acquireUseRelease(
      openDispatchStore(home),
      (store) => Effect.map(importLegacyBacklog(backlogRoot(home), store), (imported) => ({ report: imported, homeId: store.homeId })),
      (store) => Effect.sync(store.close)
    )
    if (report.status === "blocked") {
      if (options.json) yield* Console.log(JSON.stringify(report))
      return yield* Effect.fail(report.reason)
    }
    if (options.activate) yield* activate(home, homeId)
    if (options.json) return yield* Console.log(JSON.stringify({ ...report, backend: options.activate ? "sqlite" : "legacy", homeId }))
    yield* Console.log("Reconciled " + report.tasks + " tasks. " + (options.activate ? "SQLite is now in use." : "Legacy state is still in use.") + " Source SHA-256: " + report.sourceHash)
  }).pipe(Effect.mapError((error) => typeof error === "string" ? error
    : error instanceof OpenDispatchStoreError ? "cannot open dispatch.sqlite: " + String(error.cause)
    : error.message)))
