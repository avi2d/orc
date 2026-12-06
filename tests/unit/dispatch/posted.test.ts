import { describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { Deferred, Effect, Fiber, FileSystem } from "effect"
import { parseDispatchArgs } from "../../../packages/run/src/app/dispatch-args"
import { addTask, claimTask, closeStartedTask, listTasks, markPosted, rewriteClosed, writeTaken } from "../../../packages/run/src/entities/backlog/index"
import { markEventPosted, recordEvent, unpostedEvents } from "../../../packages/run/src/entities/events/index"
import { claim, run, spec, withBacklog } from "../../lib/dispatch-beat"

const closeStarted = async (root: string, project = "orc"): Promise<string> => {
  const record = await run(addTask(root, { ...spec, project }))
  const id = record.spec.id
  await run(claimTask(root, id))
  await run(writeTaken(root, { spec: record.spec, hold: null, parked: null, state: { kind: "started", claim, started: { at: "2026-10-27T10:02:00.000Z", log: root + "/logs/" + id + ".log" } } }))
  await run(closeStartedTask(root, id, "done", "", { pr: null, report: null }, "2026-10-27T11:00:00.000Z"))
  return id
}

describe("marking a close posted", () => {
  test("concurrent marks wait for each other instead of overwriting a posted record", async () => {
    await withBacklog(async (root) => {
      await closeStarted(root)
      const marks = await run(Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const holding = yield* Deferred.make<void>()
        const misses = yield* Effect.forEach(Array.from({ length: 7 }), () => Deferred.make<void>())
        const holderFs = {
          ...fs,
          readFileString: (file: string, options?: Parameters<typeof fs.readFileString>[1]) => file.includes(".grab-")
            ? Deferred.succeed(holding, undefined).pipe(Effect.andThen(Effect.forEach(misses, Deferred.await)), Effect.andThen(fs.readFileString(file, options)))
            : fs.readFileString(file, options)
        } satisfies FileSystem.FileSystem
        const missingFs = (missed: Deferred.Deferred<void>) => ({
          ...fs,
          rename: (from: string, to: string) => fs.rename(from, to).pipe(Effect.tapError(() => Deferred.succeed(missed, undefined)))
        } satisfies FileSystem.FileSystem)
        const holder = yield* markPosted(root, "orc-1", "2026-10-27T11:01:00.000Z").pipe(Effect.provideService(FileSystem.FileSystem, holderFs), Effect.forkChild)
        yield* Deferred.await(holding)
        const waiters = yield* Effect.forEach(misses, (missed) => markPosted(root, "orc-1", "2026-10-27T11:01:30.000Z").pipe(Effect.provideService(FileSystem.FileSystem, missingFs(missed))), { concurrency: "unbounded" })
        return [yield* Fiber.join(holder), ...waiters]
      }))
      expect(marks).toEqual([true, false, false, false, false, false, false, false])
      expect((await run(listTasks(root))).map((task) => task.state.kind === "closed" ? task.state.postedAt : null)).toEqual(["2026-10-27T11:01:00.000Z"])
      expect(await readdir(join(root, "closed"))).toEqual(["orc-1.md"])
      expect(await run(markPosted(root, "orc-1", "2026-10-27T11:02:00.000Z"))).toBe(false)
      expect((await run(listTasks(root))).map((task) => task.state.kind === "closed" ? task.state.postedAt : null)).toEqual(["2026-10-27T11:01:00.000Z"])
    })
  })

  test("a mark that waits through a later close of the same task leaves that close unposted", async () => {
    await withBacklog(async (root) => {
      await closeStarted(root)
      const mark = await run(Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const holding = yield* Deferred.make<void>()
        const seen = yield* Deferred.make<void>()
        const reclose = yield* rewriteClosed(root, "orc-1", (fresh) => Deferred.succeed(holding, undefined).pipe(Effect.andThen(Deferred.await(seen)), Effect.as(fresh.state.kind === "closed"
          ? { kind: "write" as const, record: { ...fresh, state: { ...fresh.state, closedAt: "2026-10-27T12:00:00.000Z" } }, result: undefined }
          : { kind: "keep" as const, result: undefined }))).pipe(Effect.forkChild)
        const waitingFs = {
          ...fs,
          readFileString: (file: string, options?: Parameters<typeof fs.readFileString>[1]) =>
            fs.readFileString(file, options).pipe(Effect.tap(() => file.includes(".grab-") ? Deferred.succeed(seen, undefined) : Effect.void))
        } satisfies FileSystem.FileSystem
        yield* Deferred.await(holding)
        const marked = yield* markPosted(root, "orc-1", "2026-10-27T11:01:00.000Z").pipe(Effect.provideService(FileSystem.FileSystem, waitingFs), Effect.result)
        yield* Fiber.join(reclose)
        return marked
      }))
      expect(mark).toMatchObject({ failure: { _tag: "BacklogError", detail: "orc-1 was closed again while orc waited for it, so orc left the new close unchanged" } })
      expect((await run(listTasks(root))).map((task) => task.state.kind === "closed" ? [task.state.closedAt, task.state.postedAt] : null)).toEqual([["2026-10-27T12:00:00.000Z", null]])
    })
  })

  test("a dotted project's id acme.io-1 is a task id, not the event key acme.io-1", async () => {
    expect(parseDispatchArgs("backlog", ["posted", "acme.io-1"])).toEqual({ kind: "MarkPosted", id: "acme.io-1" })
    expect(parseDispatchArgs("backlog", ["posted", "acme.io-1.merged"])).toEqual({ kind: "MarkEventPosted", key: "acme.io-1.merged" })
    await withBacklog(async (root) => {
      expect(await closeStarted(root, "acme.io")).toBe("acme.io-1")
      expect(await run(markPosted(root, "acme.io-1", "2026-10-27T11:01:00.000Z"))).toBe(true)
      expect((await run(listTasks(root))).map((task) => task.state.kind === "closed" ? task.state.postedAt : null)).toEqual(["2026-10-27T11:01:00.000Z"])
    })
  })

  test("an uppercase-and-underscore project's merged event My_App-1.merged is posted instead of dropped", async () => {
    await withBacklog(async (root) => {
      const record = await run(addTask(root, { ...spec, project: "My_App" }))
      expect(record.spec.id).toBe("My_App-1")
      const key = record.spec.id + ".merged"
      await run(recordEvent(root, { key, at: "2026-10-27T11:00:00.000Z", text: "My_App-1 Fix the thing merged" }))
      expect((await run(unpostedEvents(root))).map((event) => event.key)).toEqual([key])
      expect(parseDispatchArgs("backlog", ["posted", key])).toEqual({ kind: "MarkEventPosted", key })
      expect(await run(markEventPosted(root, key))).toBe(true)
      expect(await run(unpostedEvents(root))).toEqual([])
    })
  })
})
