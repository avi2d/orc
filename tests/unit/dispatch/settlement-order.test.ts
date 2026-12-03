import { expect, test } from "bun:test"
import { Effect, FileSystem } from "effect"
import { closeNow } from "../../../packages/run/src/app/dispatch-close"
import { addTask, backlogPaths, claimTask, findTask, listTasks, markPosted, publishClosed, writeTaken } from "../../../packages/run/src/entities/backlog/index"
import { answerTask, parkStartedTask } from "../../../packages/run/src/entities/parked-runs/index"
import { readRoom } from "../../../packages/run/src/widgets/beat/beat-place"
import { claim, config, run, spec, withBacklog } from "../../lib/dispatch-beat"

const at = "2026-10-27T10:05:00.000Z"

const modes = [
  ["close does not leave its started grab when posted takes the closed record", "close"],
  ["answer does not leave its unanswered grab when posted takes the decision", "answer"],
  ["park does not leave its started grab when answer takes the parked record", "park"],
  ["a failed start does not leave a busy claim when posted takes the failure", "start-failed"]
] as const

test.each(modes)("%s", async (_name, mode) => {
  await withBacklog(async (home) => {
    const root = home + "/backlog"
    const paths = backlogPaths(root)
    const task = await run(addTask(root, mode === "answer" ? { ...spec, kind: "decision" } : spec))
    const id = task.spec.id
    const source = mode === "answer" ? "new" : "taken"
    const destination = mode === "park" ? "new" : "closed"
    if (source === "taken") {
      await run(claimTask(root, id))
      await run(writeTaken(root, { ...task, state: { kind: "started", claim, started: { at, log: paths.logFile(id) } } }))
    }

    const observed = await run(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const snapshots: Array<{ readonly source: ReadonlyArray<string>; readonly busy: number | undefined }> = []
      const downstreamFileSystem = {
        ...fs,
        readFileString: (path: string, options?: Parameters<typeof fs.readFileString>[1]) =>
          fs.readFileString(path, options).pipe(Effect.tap(() => path.startsWith(paths.folder(destination) + "/." + id + ".grab-")
            ? Effect.gen(function*() {
              const sourceFiles = yield* fs.readDirectory(paths.folder(source))
              const tasks = yield* listTasks(root)
              snapshots.push({ source: sourceFiles, busy: readRoom(config.machines, tasks)[0]?.busy })
            }).pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.orDie)
            : Effect.void))
      } satisfies FileSystem.FileSystem
      const downstream = mode === "park"
        ? answerTask(root, id, "q1=Keep it", at).pipe(Effect.asVoid)
        : markPosted(root, id, at).pipe(Effect.asVoid)
      const observePublication = (to: string) => to === paths.taskFile(destination, id)
        ? downstream.pipe(Effect.provideService(FileSystem.FileSystem, downstreamFileSystem), Effect.orDie)
        : Effect.void
      const interleave = {
        ...fs,
        link: (from: string, to: string) => fs.link(from, to).pipe(Effect.tap(() => observePublication(to))),
        rename: (from: string, to: string) => fs.rename(from, to).pipe(Effect.tap(() => observePublication(to)))
      } satisfies FileSystem.FileSystem
      const settle = mode === "close"
        ? closeNow({ kind: "CloseTask", id, outcome: "done", reason: "finished" }, home).pipe(Effect.asVoid)
        : mode === "park"
          ? parkStartedTask(root, id, "orc/" + id, [{ id: "q1", text: "Keep it?" }], at, "run-1").pipe(Effect.asVoid)
          : mode === "answer"
            ? answerTask(root, id, "Keep it", at).pipe(Effect.asVoid)
            : publishClosed(root, {
              ...task,
              state: { kind: "closed", claim, closing: { outcome: "start-failed", reason: "start command failed" }, closedAt: at, postedAt: null }
            }).pipe(Effect.asVoid)
      yield* settle.pipe(Effect.provideService(FileSystem.FileSystem, interleave))
      return snapshots
    }))

    expect(observed).toEqual([{ source: [], busy: 0 }])
    const settled = await run(findTask(root, id))
    if (mode === "park") {
      expect(settled).toMatchObject({ state: { kind: "new" }, parked: { questions: [{ id: "q1", answer: { words: "Keep it" } }] } })
    } else {
      expect(settled.state).toMatchObject({ kind: "closed", postedAt: at })
    }
  })
})
