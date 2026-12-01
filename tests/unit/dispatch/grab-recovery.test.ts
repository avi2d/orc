import { describe, expect, test } from "bun:test"
import { mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect, FileSystem } from "effect"
import { addTask, claimTask, listTasks, readActiveTasks, writeTaken } from "../../../packages/run/src/entities/backlog/index"
import { newGrab } from "../../../packages/run/src/entities/backlog/backlog-write"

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

test.each(["grab", "restore", "consecutive rewrites"] as const)("reading active tasks does not lose a started claim during %s", async (move) => {
  await withRoot(async (root) => {
    const task = await run(addTask(root, spec))
    const id = task.spec.id
    const claim = { beat: "beat-one", machine: "main", account: "account", takenAt: spec.created }
    await run(claimTask(root, id))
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

describe("a grab left by a killed process", () => {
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
