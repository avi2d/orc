import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Deferred, Effect, Exit, Fiber, FileSystem, Path } from "effect"
import { closeNow } from "../../../packages/run/src/app/dispatch-close"
import { addTask, claimTask, claimUnheld, listTasks, parseTaskFile, readActiveTasks, renderTaskFile, writeTaken } from "../../../packages/run/src/entities/backlog/index"
import { newGrab } from "../../../packages/run/src/entities/backlog/backlog-write"
import { handAnswersToResume } from "../../../packages/run/src/entities/parked-runs/index"
import { runBeat } from "../../../packages/run/src/widgets/beat/beat"
import { quietSources } from "../../lib/beat-sources"
import { backlogStates, config, quotaReply } from "../../lib/dispatch-beat"

const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)))

const spec = { title: "Fix the thing", project: "orc", kind: "ship" as const, internal: false, machine: null, parent: null, split: null, dependsOn: [], priority: 0 as const, created: "2026-10-27T10:00:00.000Z", body: "# Fix the thing\n" }

const withRoot = async (body: (root: string) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "orc-grab-"))
  try {
    await body(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

// Linux caps pids at 2^22 and macOS at 99999, so no process ever holds this one.
const deadPid = 2 ** 31 - 1

const grabbedName = (id: string, pid: number): string => "." + id + ".grab-" + pid + "-" + crypto.randomUUID() + ".tmp"
const isDispatchGrab = (id: string, name: string): boolean => name.startsWith("." + id + ".grab-dispatch-")

const claim = { beat: "beat-one", machine: "main", account: "main", takenAt: spec.created }

const takeTask = async (root: string) => {
  const task = await run(addTask(root, spec))
  await run(claimTask(root, task.spec.id))
  const taken = { ...task, state: { kind: "taken", claim } } as const
  await run(writeTaken(root, taken))
  return taken
}

test.each(["canonical", "grabbed"] as const)("reading a %s claim reports a directory at its path instead of treating it as a free slot", async (name) => {
  await withRoot(async (root) => {
    const task = await takeTask(root)
    const id = task.spec.id
    const taken = join(root, "taken")
    const canonical = join(taken, id + ".md")
    const broken = name === "canonical" ? canonical : join(taken, grabbedName(id, process.pid))
    await rm(canonical)
    await mkdir(broken)

    const error = await run(Effect.flip(readActiveTasks(root)))
    expect(error._tag).toBe("BacklogError")
    expect(error.detail).toStartWith("cannot read " + broken + ":")
  })
})

test("a reused active reader reports a rewritten assignment instead of the cached machine", async () => {
  await withRoot(async (root) => {
    const task = await takeTask(root)
    const read = readActiveTasks(root)
    expect(await run(read)).toEqual([task])

    const moved = { ...task, state: { ...task.state, claim: { ...claim, machine: "next" } } }
    await run(writeTaken(root, moved))
    expect(await run(read)).toEqual([moved])
  })
})

test("reading active tasks counts a recoverable grab until the task is requeued without restoring the grab", async () => {
  await withRoot(async (root) => {
    const task = await takeTask(root)
    const id = task.spec.id
    const taken = join(root, "taken")
    const grab = grabbedName(id, deadPid)
    await rename(join(taken, id + ".md"), join(taken, grab))
    const original = await readFile(join(taken, grab), "utf8")
    const read = readActiveTasks(root)

    expect(await run(read)).toEqual([task])
    expect(await readdir(taken)).toEqual([grab])

    const queued = { ...task, state: { kind: "new" } } as const
    await writeFile(join(root, "new", id + ".md"), renderTaskFile(queued))
    expect(await run(read)).toEqual([])
    expect(await readdir(taken)).toEqual([grab])
    expect(await readFile(join(taken, grab), "utf8")).toBe(original)
  })
})

test("reading active tasks does not let a retry's old closed grab hide the current claim", async () => {
  await withRoot(async (root) => {
    const task = await takeTask(root)
    const closed = join(root, "closed")
    const grab = grabbedName(task.spec.id, deadPid)
    await writeFile(join(closed, grab), renderTaskFile({
      ...task,
      state: {
        kind: "closed",
        claim: { ...claim, beat: "beat-previous", takenAt: "2026-10-27T09:00:00.000Z" },
        closing: { outcome: "start-failed", reason: "the start command did not run" },
        closedAt: "2026-10-27T09:01:00.000Z",
        postedAt: null
      }
    }))

    expect(await run(readActiveTasks(root))).toEqual([task])
    expect(await readdir(closed)).toEqual([grab])
  })
})

test.each(["grab", "restore", "consecutive rewrites"] as const)("reading active tasks does not lose a started claim during %s", async (move) => {
  await withRoot(async (root) => {
    const task = await takeTask(root)
    const id = task.spec.id
    const state = { kind: "started", claim, started: { at: spec.created, log: "/example/orc/start.log" } } as const
    await run(writeTaken(root, { ...task, state }))
    const taken = join(root, "taken")
    const canonical = join(taken, id + ".md")
    const firstGrab = join(taken, grabbedName(id, process.pid))
    const secondGrab = join(taken, grabbedName(id, process.pid))
    if (move !== "grab") await rename(canonical, firstGrab)
    const active = await run(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      let listings = 0
      const readDirectory: typeof fs.readDirectory = (path, options) => fs.readDirectory(path, options).pipe(
        Effect.tap(() => {
          if (path !== taken) return Effect.void
          listings += 1
          if (listings === 1 && move === "grab") return fs.rename(canonical, firstGrab)
          if (listings === 1 && move === "restore") return fs.rename(firstGrab, canonical)
          if (listings === 2 && move === "consecutive rewrites") {
            return fs.rename(firstGrab, canonical).pipe(Effect.andThen(fs.rename(canonical, secondGrab)))
          }
          return Effect.void
        })
      )
      return yield* readActiveTasks(root).pipe(
        Effect.provideService(FileSystem.FileSystem, { ...fs, readDirectory })
      )
    }))
    expect(active).toMatchObject([{ spec: { id }, state }])
    const finalFile = move === "grab" ? firstGrab : move === "restore" ? canonical : secondGrab
    expect(await readdir(taken)).toEqual([basename(finalFile)])
  })
})

const writeBeatConfig = async (root: string, slots: number): Promise<void> => {
  await writeFile(join(root, "dispatch.json"), JSON.stringify({
    machines: [{ name: claim.machine, priority: 1, slots, start: ["true"] }],
    quota: { ...config.quota, command: ["printf", "%s", quotaReply] }
  }))
  await writeFile(join(root, "projects.json"), JSON.stringify({
    projects: [{ name: spec.project, checkouts: { [claim.machine]: "/checkout" } }]
  }))
}

test("an outgoing beat counting canonical files cannot overfill the last slot before a new beat starts", async () => {
  await withRoot(async (root) => {
    const first = await run(addTask(root, spec))
    const next = await run(addTask(root, spec))
    const taken = join(root, "taken")
    const firstFile = join(taken, first.spec.id + ".md")
    const nextFile = join(taken, next.spec.id + ".md")
    await writeBeatConfig(root, 1)
    let outgoingBusy: number | undefined

    const report = await run(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const outgoingGuard = Effect.gen(function*() {
        expect(yield* claimTask(root, next.spec.id)).toBe(true)
        yield* writeTaken(root, { ...next, state: { kind: "taken", claim } })
        const names = yield* fs.readDirectory(taken)
        const active = yield* Effect.forEach(names.filter((name) => name.endsWith(".md")), (name) =>
          Effect.flatMap(fs.readFileString(join(taken, name)), (bytes) => parseTaskFile(join(taken, name), "taken", bytes))
        )
        outgoingBusy = active.filter(({ state }) =>
          (state.kind === "taken" || state.kind === "started") && state.claim?.machine === claim.machine
        ).length
        if (outgoingBusy > 1) {
          yield* writeTaken(root, next)
          yield* fs.rename(nextFile, join(root, "new", next.spec.id + ".md"))
        } else {
          yield* writeTaken(root, { ...next, state: { kind: "started", claim, started: { at: spec.created, log: join(root, "logs", next.spec.id + ".log") } } })
        }
      }).pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.orDie)
      const rename: typeof fs.rename = (from, to) =>
        (to === firstFile && outgoingBusy === undefined ? outgoingGuard : Effect.void).pipe(Effect.andThen(fs.rename(from, to)))
      return yield* runBeat(root, root, quietSources()).pipe(Effect.provideService(FileSystem.FileSystem, { ...fs, rename }))
    }))

    expect(outgoingBusy).toBe(2)
    expect(report.actions).toContainEqual({ kind: "started", task: first.spec.id, machine: claim.machine, account: "main", log: join(root, "logs", first.spec.id + ".log") })
    expect(await backlogStates(root)).toEqual([first.spec.id + ":started", next.spec.id + ":new"])
  })
})

test("the beat requeues its new claim instead of stranding it when the room check cannot read a moving claim", async () => {
  await withRoot(async (root) => {
    const active = await takeTask(root)
    const log = join(root, "logs", "orc-1.log")
    await writeFile(log, "runner is active")
    await run(writeTaken(root, { ...active, state: { kind: "started", claim, started: { at: new Date().toISOString(), log } } }))
    const queued = await run(addTask(root, { ...spec, title: "Next task" }))
    const taken = join(root, "taken")
    const activeFile = join(taken, active.spec.id + ".md")
    await writeBeatConfig(root, 2)

    let activePath = activeFile
    const failed = await run(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      let claimWritten = false
      const rename: typeof fs.rename = (from, to) => fs.rename(from, to).pipe(Effect.tap(() => Effect.sync(() => {
        if (isDispatchGrab(queued.spec.id, basename(to)) && from.startsWith(taken + "/")) claimWritten = true
      })))
      const readDirectory: typeof fs.readDirectory = (path, options) => fs.readDirectory(path, options).pipe(
        Effect.tap(() => Effect.gen(function*() {
          if (!claimWritten || path !== taken) return
          if (activePath !== activeFile) yield* fs.rename(activePath, activeFile)
          activePath = join(taken, grabbedName(active.spec.id, process.pid))
          yield* fs.rename(activeFile, activePath)
        }))
      )
      return yield* Effect.flip(runBeat(root, root, quietSources())).pipe(
        Effect.provideService(FileSystem.FileSystem, { ...fs, rename, readDirectory })
      )
    }))

    expect(failed).toMatchObject({ _tag: "BacklogError", detail: "cannot read the active claim for orc-1 while its file keeps moving" })
    await rename(activePath, activeFile)
    expect(await backlogStates(root)).toEqual(["orc-1:started", "orc-2:new"])
  })
})

test("interrupting the beat inside the room check requeues its claim instead of stranding it", async () => {
  await withRoot(async (root) => {
    const task = await run(addTask(root, spec))
    await writeBeatConfig(root, 1)

    const interrupted = await run(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const reachedGuard = yield* Deferred.make<void>()
      const taken = join(root, "taken")
      const readDirectory: typeof fs.readDirectory = (path, options) => fs.readDirectory(path, options).pipe(
        Effect.tap((names) => path === taken && names.some((name) => isDispatchGrab(task.spec.id, name))
          ? Deferred.succeed(reachedGuard, undefined).pipe(Effect.andThen(Effect.never))
          : Effect.void)
      )
      const beat = yield* runBeat(root, root, quietSources()).pipe(
        Effect.provideService(FileSystem.FileSystem, { ...fs, readDirectory }),
        Effect.forkChild
      )
      const reached = yield* Effect.raceFirst(
        Deferred.await(reachedGuard).pipe(Effect.as(true)),
        Fiber.await(beat).pipe(Effect.as(false))
      )
      if (!reached) return false
      yield* Fiber.interrupt(beat)
      return Exit.hasInterrupts(yield* Fiber.await(beat))
    }))

    expect(interrupted).toBe(true)
    expect(await backlogStates(root)).toEqual([task.spec.id + ":new"])
  })
})

test("a close racing interrupted rollback cannot strand the dispatch claim in taken", async () => {
  await withRoot(async (home) => {
    const root = join(home, "backlog")
    const task = await run(addTask(root, spec))
    const id = task.spec.id
    const taken = join(root, "taken")
    const queued = join(root, "new", id + ".md")
    await writeBeatConfig(root, 1)

    const result = await run(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const reachedGuard = yield* Deferred.make<void>()
      const returningClaim = yield* Deferred.make<void>()
      const closeHasClaim = yield* Deferred.make<void>()
      const rollbackAttempted = yield* Deferred.make<void>()
      const readFileString: typeof fs.readFileString = (path, encoding) =>
        (path.startsWith(join(taken, "." + id + ".grab-"))
          ? Deferred.succeed(closeHasClaim, undefined).pipe(Effect.andThen(Deferred.await(rollbackAttempted)))
          : Effect.void).pipe(Effect.andThen(fs.readFileString(path, encoding)))
      const close = yield* Deferred.await(returningClaim).pipe(
        Effect.andThen(closeNow({ kind: "CloseTask", id, outcome: "failed", reason: "test close" }, home)),
        Effect.provideService(FileSystem.FileSystem, { ...fs, readFileString }),
        Effect.forkChild
      )
      const readDirectory: typeof fs.readDirectory = (path, options) => fs.readDirectory(path, options).pipe(
        Effect.tap((names) => path === taken && names.some((name) => name === id + ".md" || isDispatchGrab(id, name))
          ? Deferred.succeed(reachedGuard, undefined).pipe(Effect.andThen(Effect.never))
          : Effect.void)
      )
      const rename: typeof fs.rename = (from, to) => {
        if (to !== queued) return fs.rename(from, to)
        return Deferred.succeed(returningClaim, undefined).pipe(
          Effect.andThen(Effect.raceFirst(Deferred.await(closeHasClaim), Effect.asVoid(Fiber.await(close)))),
          Effect.andThen(fs.rename(from, to)),
          Effect.ensuring(Deferred.succeed(rollbackAttempted, undefined))
        )
      }
      const beat = yield* runBeat(root, home, quietSources()).pipe(
        Effect.provideService(FileSystem.FileSystem, { ...fs, readDirectory, rename }),
        Effect.forkChild
      )
      const reached = yield* Effect.raceFirst(
        Deferred.await(reachedGuard).pipe(Effect.as(true)),
        Fiber.await(beat).pipe(Effect.as(false))
      )
      if (!reached) return false
      yield* Fiber.interrupt(beat)
      return Exit.isFailure(yield* Fiber.await(close)) && Exit.hasInterrupts(yield* Fiber.await(beat))
    }))

    expect(result).toBe(true)
    expect(await backlogStates(root)).toEqual([id + ":new"])
  })
})

test("a later task cannot take a slot freed after the beat gives back the head of the queue", async () => {
  await withRoot(async (home) => {
    const root = join(home, "backlog")
    const first = await run(addTask(root, spec))
    const second = await run(addTask(root, { ...spec, title: "Next task" }))
    const taken = join(root, "taken")
    const firstQueued = join(root, "new", first.spec.id + ".md")
    await writeBeatConfig(root, 1)

    const pass = await run(Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const pathService = yield* Path.Path
      let competing: string | undefined
      const fillSlot = Effect.gen(function*() {
        const task = yield* addTask(root, { ...spec, title: "Competing run" })
        competing = task.spec.id
        yield* claimTask(root, task.spec.id)
        const log = join(root, "logs", task.spec.id + ".log")
        yield* fs.writeFileString(log, "runner is active")
        yield* writeTaken(root, { ...task, state: { kind: "started", claim, started: { at: spec.created, log } } })
      })
      const rename: typeof fs.rename = (from, to) => fs.rename(from, to).pipe(Effect.tap(() => {
        if (competing === undefined && from.startsWith(taken + "/") && isDispatchGrab(first.spec.id, basename(to))) {
          return fillSlot.pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.orDie)
        }
        if (to === firstQueued && competing !== undefined) {
          return closeNow({ kind: "CloseTask", id: competing, outcome: "done", reason: "freed a slot" }, home).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, pathService),
            Effect.orDie,
            Effect.asVoid
          )
        }
        return Effect.void
      }))
      return yield* runBeat(root, home, quietSources()).pipe(
        Effect.provideService(FileSystem.FileSystem, { ...fs, rename })
      )
    }))

    expect(pass.actions).toContainEqual({ kind: "given-back", task: first.spec.id, machine: claim.machine })
    expect(pass.actions).toContainEqual({ kind: "waits", task: second.spec.id, reason: "no machine with a checkout of orc has room" })
    const next = await run(runBeat(root, home, quietSources()))
    expect(next.actions.filter((action) => action.kind === "started").map((action) => action.task)).toEqual([first.spec.id])
  })
})

describe("a grab left by a killed process", () => {
  test.each(["before", "after"] as const)("a dispatch killed %s publication does not confuse queued and delivered answers", async (when) => {
    await withRoot(async (root) => {
      const task = await run(addTask(root, spec))
      const id = task.spec.id
      const taken = join(root, "taken")
      const canonical = join(taken, id + ".md")
      const question = {
        id: "r1", text: "Keep the flag?", asked: spec.created, blocks: true,
        answer: { decider: "owner", words: "Keep it", at: spec.created, relayedTo: null }
      } as const
      const queued = { ...task, parked: { branch: "orc/orc-1", questions: [question] as const } }
      await writeFile(join(root, "new", id + ".md"), renderTaskFile(queued))

      const exit = await run(Effect.gen(function*() {
        const fs = yield* FileSystem.FileSystem
        const killed = Effect.die("killed during start publication")
        const rename: typeof fs.rename = (from, to) => {
          if (to !== canonical) return fs.rename(from, to)
          return when === "before" ? killed : fs.rename(from, to).pipe(Effect.andThen(killed))
        }
        return yield* Effect.gen(function*() {
          const claimed = yield* claimUnheld(root, id, () => false)
          if (claimed.kind !== "claimed") throw new Error("expected dispatch to claim the task")
          const reservation = yield* claimed.reserve(claim)
          return yield* Effect.exit(reservation.start({ at: spec.created, log: join(root, "logs", id + ".log") }, handAnswersToResume(claimed.record).parked))
        }).pipe(Effect.provideService(FileSystem.FileSystem, { ...fs, rename }))
      }))

      expect(Exit.isFailure(exit)).toBe(true)
      const grab = (await readdir(taken)).find((name) => isDispatchGrab(id, name))
      if (grab === undefined) throw new Error("expected the killed dispatch to leave a reservation")
      await rename(join(taken, grab), join(taken, grabbedName(id, deadPid).replace(".grab-", ".grab-dispatch-")))
      const expected = when === "before"
        ? { state: { kind: "new" }, parked: { questions: [question] } }
        : { state: { kind: "started" }, parked: { questions: [{ ...question, answer: { ...question.answer, relayedTo: question.asked } }] } }
      expect(await run(listTasks(root))).toMatchObject([expected])
    })
  })

  test("recovers a dispatch grab to new instead of restoring an unstarted reservation to taken", async () => {
    await withRoot(async (root) => {
      const task = await takeTask(root)
      const id = task.spec.id
      const taken = join(root, "taken")
      const grab = grabbedName(id, deadPid).replace(".grab-", ".grab-dispatch-")
      await rename(join(taken, id + ".md"), join(taken, grab))

      expect(await backlogStates(root)).toEqual([id + ":new"])
      expect(await readdir(taken)).toEqual([])
    })
  })

  test("puts the task back in its folder with its text unchanged before the listing reads it", async () => {
    await withRoot(async (root) => {
      await run(addTask(root, spec))
      const file = join(root, "new", "orc-1.md")
      const text = await readFile(file, "utf8")
      await rename(file, join(root, "new", grabbedName("orc-1", deadPid)))
      const tasks = await run(listTasks(root))
      expect(tasks.map((task) => task.spec.id)).toEqual(["orc-1"])
      expect(await readFile(file, "utf8")).toBe(text)
      expect(await readdir(join(root, "new"))).toEqual(["orc-1.md"])
    })
  })

  test("keeps the finished result and removes the grab when the killed process already wrote it", async () => {
    await withRoot(async (root) => {
      await run(addTask(root, spec))
      const file = join(root, "new", "orc-1.md")
      const rewritten = (await readFile(file, "utf8")).replaceAll("Fix the thing", "Fix the other thing")
      await rename(file, join(root, "new", grabbedName("orc-1", deadPid)))
      await writeFile(file, rewritten)
      const tasks = await run(listTasks(root))
      expect(tasks.map((task) => task.spec.title)).toEqual(["Fix the other thing"])
      expect(await readdir(join(root, "new"))).toEqual(["orc-1.md"])
      expect(await readFile(file, "utf8")).toBe(rewritten)
    })
  })

  test("recovers a grab when a live process has reused its owner's pid", async () => {
    await withRoot(async (root) => {
      await run(addTask(root, spec))
      const file = join(root, "new", "orc-1.md")
      const text = await readFile(file, "utf8")
      const grabbed = ".orc-1.grab-" + process.pid + "-0-" + crypto.randomUUID() + ".tmp"
      await rename(file, join(root, "new", grabbed))
      expect((await run(listTasks(root))).map((task) => task.spec.id)).toEqual(["orc-1"])
      expect(await readFile(file, "utf8")).toBe(text)
    })
  })

  test("does not recover a grab still held by its original owner", async () => {
    await withRoot(async (root) => {
      await run(addTask(root, spec))
      const grab = await run(newGrab(root, "orc-1"))
      expect(await run(listTasks(root))).toEqual([])
      await run(grab.putBack)
      expect((await run(listTasks(root))).map((task) => task.spec.id)).toEqual(["orc-1"])
    })
  })

  test("leaves a grab that a live process still holds", async () => {
    await withRoot(async (root) => {
      await run(addTask(root, spec))
      const grabbed = grabbedName("orc-1", process.pid)
      await rename(join(root, "new", "orc-1.md"), join(root, "new", grabbed))
      expect(await run(listTasks(root))).toEqual([])
      expect(await readdir(join(root, "new"))).toEqual([grabbed])
    })
  })
})
