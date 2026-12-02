import { describe, expect, test } from "bun:test"
import { mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect } from "effect"
import { addTask, claimTask, closeStartedTask, listTasks, writeTaken } from "../../../packages/run/src/entities/backlog/index"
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

  test.each([
    ["does not lose the started task when the closer dies before publishing", false],
    ["does not resurrect the started task when both the closer and poster die after publication", true]
  ] as const)("%s", async (_name, published) => {
    await withRoot(async (root) => {
      const added = await run(addTask(root, spec))
      const id = added.spec.id
      const taken = join(root, "taken", id + ".md")
      const closed = join(root, "closed", id + ".md")
      const claim = { beat: "beat-1", machine: "mac", account: "main", takenAt: spec.created }
      await run(claimTask(root, id))
      await run(writeTaken(root, { ...added, state: { kind: "started", claim, started: { at: spec.created, log: join(root, "logs", id + ".log") } } }))
      const started = await readFile(taken, "utf8")
      const retired = join(root, "closed", grabbedName(id, deadPid).replace(/\.tmp$/, ".from-taken.tmp"))
      if (published) {
        await run(closeStartedTask(root, id, "done", "finished", { pr: null, report: null }, spec.created))
        await rename(closed, join(root, "closed", grabbedName(id, deadPid)))
        await writeFile(retired, started)
      } else {
        await rename(taken, retired)
      }

      expect((await run(listTasks(root))).map((task) => task.state.kind)).toEqual([published ? "closed" : "started"])
      expect(await readdir(join(root, "taken"))).toEqual(published ? [] : [id + ".md"])
      expect(await readdir(join(root, "closed"))).toEqual(published ? [id + ".md"] : [])
      if (!published) {
        expect(await readFile(taken, "utf8")).toBe(started)
      }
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
