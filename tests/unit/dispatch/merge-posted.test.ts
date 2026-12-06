import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Deferred, Effect, Fiber, FileSystem, Path } from "effect"
import { addTask, claimTask, closeStartedTask, findTask, markPosted, writeTaken } from "../../../packages/run/src/entities/backlog/index"
import { type Landing, recordStage } from "../../../packages/run/src/features/merging-a-pr/landing"

const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)))

const spec = { title: "Fix the login page", project: "orc", kind: "ship" as const, internal: false, machine: null, parent: null, split: null, dependsOn: [], priority: 0 as const, created: "2026-10-27T10:00:00.000Z", body: "# Fix the login page\n" }
const claim = { beat: "beat-1", machine: "worker", account: "main", takenAt: "2026-10-27T10:01:00.000Z" }
const pr = "https://github.com/acme/orc/pull/7"
const postedAt = "2026-10-27T12:00:00.000Z"
const approved = { head: "a".repeat(40), green: ["ci / test"] }

test("a merge stage written while markPosted holds the closed record waits and keeps both changes", async () => {
  const root = await mkdtemp(join(tmpdir(), "orc-merge-posted-"))
  try {
    await run(addTask(root, spec))
    await run(claimTask(root, "orc-1"))
    const task = await run(findTask(root, "orc-1"))
    await run(writeTaken(root, { ...task, state: { kind: "started", claim, started: { at: "2026-10-27T10:02:00.000Z", log: "/tmp/task.log" } } }))
    await run(closeStartedTask(root, "orc-1", "done", "", { pr, report: null }, "2026-10-27T11:00:00.000Z"))
    const progress: Array<string> = []
    const landing: Landing = {
      root,
      id: "orc-1",
      url: pr,
      basis: "yolo-green",
      sendBack: () => Effect.succeed(""),
      progress: (message) => Effect.sync(() => { progress.push(message) })
    }
    await run(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const missed = yield* Deferred.make<void>()
      const stageFs = {
        ...fs,
        rename: (from: string, to: string) => fs.rename(from, to).pipe(Effect.tapError(() => Deferred.succeed(missed, undefined)))
      } satisfies FileSystem.FileSystem
      const stages: Array<Fiber.Fiber<void>> = []
      const postingFs = {
        ...fs,
        readFileString: (file: string, options?: Parameters<typeof fs.readFileString>[1]) =>
          fs.readFileString(file, options).pipe(Effect.tap(() => {
            if (stages.length > 0 || !file.startsWith(join(root, "closed") + "/")) {
              return Effect.void
            }
            return Effect.gen(function*() {
              stages.push(yield* recordStage(landing, approved, "checks-running").pipe(
                Effect.provideService(FileSystem.FileSystem, stageFs),
                Effect.provideService(Path.Path, path),
                Effect.forkChild
              ))
              yield* Deferred.await(missed)
            })
          }))
      } satisfies FileSystem.FileSystem
      expect(yield* markPosted(root, "orc-1", postedAt).pipe(Effect.provideService(FileSystem.FileSystem, postingFs))).toBe(true)
      expect(stages).toHaveLength(1)
      yield* Effect.forEach(stages, Fiber.join)
    }))
    const settled = await run(findTask(root, "orc-1"))
    expect(progress).toEqual([])
    expect(settled.state.kind === "closed" ? settled.state.postedAt : null).toBe(postedAt)
    expect(settled.merge).toMatchObject({ basis: "yolo-green", stage: "checks-running", head: approved.head })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
