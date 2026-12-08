import { expect, test } from "bun:test"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { type Fixture, orcOk, runOrc, runnerTimeout, withFixture } from "../runner-helpers"
import type { AttentionItem } from "../../../packages/run/src/entities/attention/index"

const at = "2026-01-01T00:00:00.000Z"
const mergedPr = "https://github.com/example/project/pull/42"
const originalPr = "https://github.com/example/project/pull/19"

const backlog = (fixture: Fixture, ...parts: ReadonlyArray<string>): string => join(fixture.home, "backlog", ...parts)

const task = async (fixture: Fixture, id: string, fields: Readonly<Record<string, unknown>>, folder: "new" | "taken" = "new"): Promise<void> => {
  const frontmatter = { id, title: id, project: "orc", machine: null, created: at, depends_on: [], ...fields }
  await Promise.all([folder, "closed"].map((name) => mkdir(backlog(fixture, name), { recursive: true })))
  await writeFile(backlog(fixture, folder, id + ".md"), [
    "---",
    ...Object.entries(frontmatter).map(([key, value]) => key + ": " + JSON.stringify(value)),
    "---",
    "# " + id,
    ""
  ].join("\n"))
}

const parked = {
  parked_branch: "orc/parked",
  parked_at: at,
  parked_origin: { machine: "runner", run: "saved-run", pr: originalPr },
  parked_questions: [
    { id: "r1", text: "Keep the output name?", asked_at: at, owner: "user" },
    { id: "r2", text: "Keep the old flag?", asked_at: at, answer: "Keep it", answered_at: at }
  ]
}

const openItem = async (fixture: Fixture, taskId: string, kind: AttentionItem["kind"]): Promise<string> => {
  await mkdir(backlog(fixture, "attention"), { recursive: true })
  const file = backlog(fixture, "attention", taskId + "." + kind + ".record.json")
  await writeFile(file, JSON.stringify({ task: taskId, kind, text: "Waiting on a choice", asked: at, owner: "user", state: { kind: "open" } }))
  return file
}

const forbidForgeCommands = async (fixture: Fixture): Promise<string> => {
  const touchedForge = join(fixture.dir, "forge-called")
  for (const command of ["git", "gh", "gh-axi"]) {
    const file = join(fixture.dir, "bin", command)
    await writeFile(file, '#!/bin/sh\ntouch "$ORC_HOME/../forge-called"\nexit 1\n')
    await chmod(file, 0o755)
  }
  return touchedForge
}

const markLanded = (fixture: Fixture, id: string) => orcOk(fixture, ["backlog", "close", id, "--landed-in", mergedPr])

const attention = async (fixture: Fixture): Promise<unknown> => JSON.parse(await orcOk(fixture, ["attention", "--json"]))

const holdingItemLock = async (fixture: Fixture, itemId: string, whileHeld: () => Promise<void>): Promise<void> => {
  const lock = spawn("flock", ["-x", backlog(fixture, "attention", "." + itemId + ".lock.guard"), "sh", "-c", "printf ready; read done"], { stdio: ["pipe", "pipe", "pipe"] })
  try {
    await once(lock.stdout, "data")
    await whileHeld()
  } finally {
    const exited = once(lock, "exit")
    lock.stdin.end()
    await exited
  }
}

test.skipIf(process.platform !== "linux")("locked questions stay unavailable after closure without accepting a repeated manual or landed close", async () => {
  await withFixture(async (fixture) => {
    await task(fixture, "orc-1", parked)
    await task(fixture, "orc-2", { beat: "beat-example", taken_for: "runner", account: "main", taken_at: at, started_at: at }, "taken")
    for (const [id, args] of [
      ["orc-1", ["backlog", "close", "orc-1", "--landed-in", mergedPr]],
      ["orc-2", ["backlog", "close", "orc-2", "failed", "work did not finish"]]
    ] as const) {
      const file = await openItem(fixture, id, "review-question")
      const itemId = id + ".review-question.record"
      await holdingItemLock(fixture, itemId, async () => {
        const result = await runOrc(fixture, args)
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain(id + " is closed")
        expect(await attention(fixture)).toMatchObject({ items: [] })
        const answer = await runOrc(fixture, ["attention", "answer", itemId, "yes"])
        expect(answer.exitCode).toBe(1)
        expect(answer.stderr).toContain("closed")
      })
      const again = await runOrc(fixture, args)
      expect(again.exitCode).toBe(1)
      expect(again.stderr).toContain(id === "orc-1" ? "is not a parked task" : "was closed")
      expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ state: { kind: "open" } })
      expect(await attention(fixture)).toMatchObject({ items: [] })
    }
  })
}, runnerTimeout)

for (const kind of ["review-question", "worker-question", "overdue-wait", "unasked-question", "pr-ready", "check-red", "failing-command", "machine-unreached"] as const) {
  test.skipIf(process.platform !== "linux")("a locked " + kind + " item is neither listed nor answerable after a no-PR close", async () => {
    await withFixture(async (fixture) => {
      await task(fixture, "orc-1", { beat: "beat-example", taken_for: "runner", account: "main", taken_at: at, started_at: at }, "taken")
      const file = await openItem(fixture, "orc-1", kind)
      const id = "orc-1." + kind + ".record"
      expect(await attention(fixture)).toMatchObject({ items: [expect.objectContaining({ id })] })
      await holdingItemLock(fixture, id, async () => {
        const closed = await runOrc(fixture, ["backlog", "close", "orc-1", "failed", "work did not finish"])
        expect(closed.exitCode).toBe(1)
        expect(closed.stderr).toContain("orc-1 is closed failed")
        expect(await attention(fixture)).toMatchObject({ items: [] })
        expect(await orcOk(fixture, ["attention"])).toContain("nothing needs anyone")
        const answer = await runOrc(fixture, ["attention", "answer", id, "merge"])
        expect(answer.exitCode).toBe(1)
        expect(answer.stderr).toContain("is no longer open because orc-1 is closed")
        expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ state: { kind: "open" } })
      })
    })
  }, runnerTimeout)
}

for (const kind of ["review-question", "worker-question", "overdue-wait", "unasked-question"] as const) {
  test.skipIf(process.platform !== "linux")("answering a removed task’s " + kind + " item does not point to a failing command", async () => {
    await withFixture(async (fixture) => {
      await task(fixture, "orc-1", { kind: "parent" })
      await task(fixture, "orc-2", { parent: "orc-1" })
      const file = await openItem(fixture, "orc-2", kind)
      const id = "orc-2." + kind + ".record"
      expect(await attention(fixture)).toMatchObject({ items: [expect.objectContaining({ id })] })
      await holdingItemLock(fixture, id, async () => {
        const dropped = await runOrc(fixture, ["backlog", "plan", "orc-1", "--drop", "orc-2"])
        expect(dropped.exitCode).toBe(1)
        expect(dropped.stderr).toContain("cannot change attention item " + id + ": its write lock is held")
        expect(await Bun.file(backlog(fixture, "new", "orc-2.md")).exists()).toBe(false)
        expect(await attention(fixture)).toMatchObject({ items: [] })
        expect(await orcOk(fixture, ["attention"])).toContain("nothing needs anyone")
        const answer = await runOrc(fixture, ["attention", "answer", id, "yes"])
        expect(answer.exitCode).toBe(1)
        expect(answer.stderr).toContain("orc-2 was removed")
        expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ state: { kind: "open" } })
      })
      const answer = await runOrc(fixture, ["attention", "answer", id, "yes"])
      expect(answer.exitCode).toBe(1)
      expect(answer.stderr).toContain("orc-2 was removed")
      expect(answer.stderr).not.toContain("orc backlog answer")
      expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ state: { kind: "open" } })
    })
  }, runnerTimeout)
}

test("a live grab does not hide a question or report its task removed", async () => {
  await withFixture(async (fixture) => {
    await task(fixture, "orc-1", {})
    const file = await openItem(fixture, "orc-1", "review-question")
    const id = "orc-1.review-question.record"
    const taskFile = backlog(fixture, "new", "orc-1.md")
    const grabbed = backlog(fixture, "new", ".orc-1.grab-" + process.pid.toString() + "-" + crypto.randomUUID() + ".tmp")
    await rename(taskFile, grabbed)
    try {
      expect(await attention(fixture)).toMatchObject({ items: [expect.objectContaining({ id })] })
      const answer = await runOrc(fixture, ["attention", "answer", id, "yes"])
      expect(answer.exitCode).toBe(1)
      expect(answer.stderr).toContain("orc backlog answer orc-1")
      expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ state: { kind: "open" } })
    } finally {
      await rename(grabbed, taskFile)
    }
  })
}, runnerTimeout)

test("a live closed-task grab does not expose stale answers or hide the independent PR warning", async () => {
  await withFixture(async (fixture) => {
    await task(fixture, "orc-1", { beat: "beat-example", taken_for: "runner", account: "main", taken_at: at, started_at: at }, "taken")
    await orcOk(fixture, ["backlog", "close", "orc-1", "failed", "work did not finish"])
    const staleKinds = ["review-question", "worker-question", "overdue-wait", "unasked-question", "pr-ready", "check-red", "failing-command", "machine-unreached"] as const
    const files = await Promise.all(staleKinds.map((kind) => openItem(fixture, "orc-1", kind)))
    const warning = await openItem(fixture, "orc-1", "pr-closed")
    const expected = { items: [expect.objectContaining({ id: "orc-1.pr-closed.record" })] }
    expect(await attention(fixture)).toMatchObject(expected)
    const taskFile = backlog(fixture, "closed", "orc-1.md")
    const grabbed = backlog(fixture, "closed", ".orc-1.grab-" + process.pid.toString() + "-" + crypto.randomUUID() + ".tmp")
    await rename(taskFile, grabbed)
    try {
      expect(await attention(fixture)).toMatchObject(expected)
      const text = await orcOk(fixture, ["attention"])
      expect(text).toContain("orc-1.pr-closed.record")
      for (const kind of staleKinds) {
        const id = "orc-1." + kind + ".record"
        expect(text).not.toContain(id)
        const answer = await runOrc(fixture, ["attention", "answer", id, "merge"])
        expect(answer.exitCode).toBe(1)
        expect(answer.stderr).toContain("orc-1 moved while orc read it, run again")
      }
      for (const file of [...files, warning]) {
        expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ state: { kind: "open" } })
      }
    } finally {
      await rename(grabbed, taskFile)
    }
    expect(await attention(fixture)).toMatchObject(expected)
    const answer = await runOrc(fixture, ["attention", "answer", "orc-1.pr-ready.record", "merge"])
    expect(answer.exitCode).toBe(1)
    expect(answer.stderr).toContain("is no longer open because orc-1 is closed")
    await orcOk(fixture, ["attention", "answer", "orc-1.pr-closed.record", "noted"])
  })
}, runnerTimeout)

test("plan drop withdraws a removed child's PR item instead of failing after deletion", async () => {
  await withFixture(async (fixture) => {
    await task(fixture, "orc-1", { kind: "parent" })
    await task(fixture, "orc-2", { parent: "orc-1" })
    const file = await openItem(fixture, "orc-2", "pr-ready")
    await orcOk(fixture, ["backlog", "plan", "orc-1", "--drop", "orc-2"])
    expect(await Bun.file(backlog(fixture, "new", "orc-2.md")).exists()).toBe(false)
    expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({ state: { kind: "withdrawn" } })
  })
}, runnerTimeout)

test("a parked child closed as landed stays visible as done with its landing PR without touching its branch", async () => {
  await withFixture(async (fixture) => {
    await task(fixture, "orc-1", { kind: "parent" })
    await task(fixture, "orc-2", { parent: "orc-1", ...parked })
    const question = await openItem(fixture, "orc-2", "review-question")
    const green = await openItem(fixture, "orc-2", "pr-ready")
    const red = await openItem(fixture, "orc-2", "check-red")
    await openItem(fixture, "orc-1", "review-question")
    const touchedForge = await forbidForgeCommands(fixture)

    expect(await orcOk(fixture, ["backlog", "plan", "orc-1"])).toContain("0 of 1 done")
    expect(await markLanded(fixture, "orc-2")).toBe("closed orc-2 done: work landed in " + mergedPr + "\n")
    const plan = await orcOk(fixture, ["backlog", "plan", "orc-1"])
    expect(plan).toContain("1 of 1 done")
    expect(plan).toContain("orc-2 done landed in " + mergedPr + " orc-2")
    expect(await Bun.file(backlog(fixture, "new", "orc-2.md")).exists()).toBe(false)
    const board: unknown = JSON.parse(await orcOk(fixture, ["backlog", "--json"]))
    expect(board).toMatchObject({ tasks: expect.arrayContaining([
      expect.objectContaining({
        id: "orc-2", status: "closed", outcome: "done", reason: "work landed in " + mergedPr, landedIn: mergedPr, pr: null,
        parked: expect.objectContaining({ questions: [expect.objectContaining({ id: "r2", answer: { words: "Keep it", at, decider: "owner" } })] })
      })
    ]) })
    expect(await attention(fixture)).toMatchObject({ items: [expect.objectContaining({ task: "orc-1" })] })
    for (const file of [question, green, red]) {
      const stored: unknown = JSON.parse(await readFile(file, "utf8"))
      expect(stored).toMatchObject({ state: { kind: "withdrawn", reason: "task closed" } })
    }
    expect(await Bun.file(touchedForge).exists()).toBe(false)
  })
}, runnerTimeout)

test("an externally completed parked prerequisite releases a ship task without deleting its dependency", async () => {
  await withFixture(async (fixture) => {
    await task(fixture, "orc-1", parked)
    await task(fixture, "orc-2", { priority: 0, depends_on: ["orc-1"] })
    const board = async (): Promise<unknown> => JSON.parse(await orcOk(fixture, ["backlog", "--json"]))
    expect(await board()).toMatchObject({ tasks: expect.arrayContaining([
      expect.objectContaining({ id: "orc-2", waiting: expect.objectContaining({ kind: "depends", detail: "waits on orc-1" }) })
    ]) })
    await markLanded(fixture, "orc-1")
    expect(await board()).toMatchObject({ tasks: expect.arrayContaining([
      expect.objectContaining({ id: "orc-2", dependsOn: ["orc-1"], wait: null, waiting: expect.objectContaining({ kind: "room" }) })
    ]) })
  })
}, runnerTimeout)

test("close --landed-in refuses an unparked task and a link that is not a PR", async () => {
  await withFixture(async (fixture) => {
    await task(fixture, "orc-1", {})
    await task(fixture, "orc-2", parked)
    const unparked = await runOrc(fixture, ["backlog", "close", "orc-1", "--landed-in", mergedPr])
    expect(unparked.exitCode).toBe(1)
    expect(unparked.stderr).toContain("orc-1 is not a parked task")
    const badLink = await runOrc(fixture, ["backlog", "close", "orc-2", "--landed-in", "https://github.com/example/project/issues/42"])
    expect(badLink.exitCode).toBe(1)
    expect(badLink.stderr).toContain("takes the full URL of the merged PR")
    expect(await Bun.file(backlog(fixture, "new", "orc-1.md")).exists()).toBe(true)
    expect(await Bun.file(backlog(fixture, "new", "orc-2.md")).exists()).toBe(true)
  })
}, runnerTimeout)

test("manual close and drop withdraw pr-ready items instead of leaving merge requests in attention", async () => {
  await withFixture(async (fixture) => {
    await task(fixture, "orc-1", parked)
    await task(fixture, "orc-2", { beat: "beat-example", taken_for: "runner", account: "main", taken_at: at, started_at: at }, "taken")
    const dropped = await openItem(fixture, "orc-1", "pr-ready")
    const closed = await openItem(fixture, "orc-2", "pr-ready")
    expect(await attention(fixture)).toMatchObject({ items: [expect.anything(), expect.anything()] })
    await orcOk(fixture, ["backlog", "drop", "orc-1", "no longer needed"])
    await orcOk(fixture, ["backlog", "close", "orc-2", "failed", "work did not finish"])
    expect(await attention(fixture)).toMatchObject({ items: [] })
    for (const file of [dropped, closed]) {
      const stored: unknown = JSON.parse(await readFile(file, "utf8"))
      expect(stored).toMatchObject({ state: { kind: "withdrawn", reason: "task closed" } })
    }
  })
}, runnerTimeout)
