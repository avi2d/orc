import { expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { join } from "node:path"
import { orcOk, runOrc, runnerTimeout, withFixture } from "../runner-helpers"

test("orc backlog drop closes a new task as dropped through the bin instead of refusing it the way close and stop do", async () => {
  await withFixture(async (fixture) => {
    await writeFile(join(fixture.home, "backlog", "dispatch.json"), JSON.stringify({
      machines: [{ name: "linux", slots: 1, start: ["true"] }],
      quota: { provider: "acme", command: ["orc-quota"], accounts: [{ name: "main", kind: "none" }], floorPercent: 15 }
    }))
    await orcOk(fixture, ["backlog", "add", "orc", "task.md"])
    const closed = await runOrc(fixture, ["backlog", "close", "orc-1", "failed"])
    expect({ code: closed.exitCode, error: closed.stderr.trim() }).toEqual({ code: 1, error: "orc: orc-1 is new, and only a started task closes" })
    expect(await orcOk(fixture, ["backlog", "drop", "orc-1", "no", "longer", "wanted"])).toBe("dropped orc-1: no longer wanted\n")
    expect(JSON.parse(await orcOk(fixture, ["backlog", "--json"]))).toMatchObject({ tasks: [
      { id: "orc-1", status: "closed", outcome: "dropped", reason: "no longer wanted", claim: null, postedAt: null }
    ] })
    expect(await orcOk(fixture, ["backlog"])).toContain("orc-1 orc dropped: no longer wanted")
    const again = await runOrc(fixture, ["backlog", "drop", "orc-1", "twice"])
    expect({ code: again.exitCode, error: again.stderr.trim() }).toEqual({ code: 1, error: "orc: orc-1 is already closed dropped" })
  })
}, runnerTimeout)

test.skipIf(process.platform !== "linux")("a locked obsolete hold does not hide closure or withdraw an independent PR warning", async () => {
  await withFixture(async (fixture) => {
    await writeFile(join(fixture.home, "backlog", "dispatch.json"), JSON.stringify({
      machines: [{ name: "linux", slots: 1, start: ["true"] }],
      quota: { provider: "acme", command: ["orc-quota"], accounts: [{ name: "main", kind: "none" }], floorPercent: 15 }
    }))
    await orcOk(fixture, ["backlog", "add", "orc", "task.md"])
    await orcOk(fixture, ["backlog", "hold", "orc-1", "--reason", "Choose", "--until", "2020-01-01"])
    const folder = join(fixture.home, "backlog", "attention")
    await mkdir(folder, { recursive: true })
    const id = "orc-1.overdue-wait.2020-01-01"
    const warning = "orc-1.pr-closed.example"
    const item = {
      kind: "overdue-wait", task: "orc-1", text: "Choose",
      subject: "The hold", options: [{ text: "answer", outcome: "Answer the hold" }],
      recommendation: "answer", asked: "2020-01-02T00:00:00.000Z", owner: "user", state: { kind: "open" }
    }
    await writeFile(join(folder, id + ".json"), JSON.stringify(item))
    await writeFile(join(folder, warning + ".json"), JSON.stringify({ ...item, kind: "pr-closed", text: "PR closed without merging" }))
    const lock = spawn("flock", ["-x", join(folder, "." + id + ".lock.guard"), "sh", "-c", "printf ready; read done"], { stdio: ["pipe", "pipe", "pipe"] })
    try {
      await once(lock.stdout, "data")
      const dropped = await runOrc(fixture, ["backlog", "drop", "orc-1", "duplicate"])
      expect(dropped.exitCode).toBe(1)
      expect(dropped.stderr).toContain("orc-1 is closed dropped")
      const queue = JSON.parse(await orcOk(fixture, ["attention", "--json"]))
      expect(queue.items.map((entry: { id: string }) => entry.id)).toEqual([warning])
      for (const args of [["attention", "answer", id, "yes"], ["backlog", "answer", "orc-1", "yes"]]) {
        const answer = await runOrc(fixture, args)
        expect(answer.exitCode).toBe(1)
        expect(answer.stderr).toContain("closed")
      }
    } finally {
      const exited = once(lock, "exit")
      lock.stdin.end()
      await exited
    }
    const again = await runOrc(fixture, ["backlog", "drop", "orc-1", "duplicate"])
    expect({ code: again.exitCode, error: again.stderr.trim() }).toEqual({ code: 1, error: "orc: orc-1 is already closed dropped" })
    expect(JSON.parse(await readFile(join(folder, id + ".json"), "utf8")).state.kind).toBe("open")
    const queue = JSON.parse(await orcOk(fixture, ["attention", "--json"]))
    expect(queue.items.map((entry: { id: string }) => entry.id)).toEqual([warning])
  })
}, runnerTimeout)
