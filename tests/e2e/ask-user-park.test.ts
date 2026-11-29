import { describe, expect, test } from "bun:test"
import { readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect } from "effect"
import { insertSignal, insertStep, openDatabase, recordRun } from "../../packages/run/src/entities/run-history/index"
import { backlogTaskOne, refuseOnQuestions, startOnLinux } from "./parked-helpers"
import { binPath, fakeQuota, mainToken, orcOk, queuedArgs, runnerTimeout, withFixture, type Fixture } from "./runner-helpers"

test("a timed-out image allowance question parks with its structured choices instead of dropping them from backlog JSON", async () => {
  await withFixture(async (fixture) => {
    const question = {
      id: "ask-1",
      text: "The weekly image allowance is 12 percent. How should this task proceed?",
      blocks: true,
      options: [
        { text: "Retry the allowance check", outcome: "The worker checks the remaining allowance again" },
        { text: "Use existing images", outcome: "The worker continues without generating images" }
      ],
      recommendation: "Retry the allowance check"
    }
    await startOnLinux(fixture)
    await refuseOnQuestions(fixture, [question], "implement")
    expect(await orcOk(fixture, ["beat"])).toContain("parked orc-1 on orc/orc-1 for the captain's answer to ask-1")
    expect(await backlogTaskOne(fixture)).toMatchObject({
      id: "orc-1",
      status: "new",
      parked: { branch: "orc/orc-1", questions: [{ ...question, answer: null }] }
    })

    expect(await orcOk(fixture, ["beat"])).toContain("waits orc-1: parked on orc/orc-1 for the captain's answer to ask-1")
    const dispatches = async () => (await readFile(join(fixture.pueue, "added-tasks"), "utf8")).trimEnd().split("\n")
      .filter((line) => line.startsWith(fixture.home + " orc-1 orc "))
    expect(await dispatches()).toEqual([fixture.home + " orc-1 orc 77"])

    await orcOk(fixture, ["backlog", "answer", "orc-1", "ask-1=Retry the allowance check"])
    expect(await orcOk(fixture, ["beat"])).toContain("started orc-1")
    expect(await queuedArgs(fixture)).toEqual(expect.arrayContaining(["--answer", "ask-1=Retry the allowance check"]))
    expect(await dispatches()).toEqual([fixture.home + " orc-1 orc 77", fixture.home + " orc-1 orc 78"])
  })
}, runnerTimeout)

describe("an ask-user finding parks as a question", () => {
  test("an unanswered ask-user finding parks with its text and resumes with its answer instead of closing failed", async () => {
    await withFixture(async (fixture: Fixture) => {
      await fakeQuota(fixture)
      await writeFile(join(fixture.home, "backlog", "dispatch.json"), JSON.stringify({
        machines: [{ name: "linux", slots: 1, start: [process.execPath, binPath, "runner", "start"] }],
        quota: { provider: "acme", command: ["orc-quota"], accounts: [{ name: "main", tokenFile: mainToken }], floorPercent: 15 }
      }))
      await writeFile(join(fixture.pueue, "status.json"), JSON.stringify({ tasks: {}, groups: {} }))
      await orcOk(fixture, ["backlog", "add", "orc", "task.md", "--priority", "0", "--machine", "linux"])
      await orcOk(fixture, ["beat"])
      await rm(join(fixture.pueue, "add-args"), { force: true })
      await writeFile(join(fixture.pueue, "status.json"), JSON.stringify({
        tasks: {
          "77": {
            id: 77,
            label: fixture.home + " orc-1",
            group: "orc",
            path: fixture.checkout,
            status: { Done: { start: "2026-11-02T10:00:00Z", end: "2026-11-02T10:30:00Z", result: { Failed: 1 } } }
          }
        },
        groups: {}
      }))
      const db = await Effect.runPromise(openDatabase(fixture.home).pipe(Effect.provide(BunServices.layer)))
      try {
        Effect.runSync(recordRun(db, {
          id: "run-1",
          project: fixture.checkout,
          branch: "orc/orc-1",
          taskFile: "task.md",
          status: "failed",
          started: "2026-11-02T10:00:05.000Z",
          ended: "2026-11-02T10:29:00.000Z",
          prLink: null
        }))
        const step = insertStep(db, { runId: "run-1", name: "no-mistakes", attempt: 1, status: "failed", started: "2026-11-02T10:20:00.000Z", ended: "2026-11-02T10:29:00.000Z", agentFile: null, piSessionFile: null })
        insertSignal(db, { stepId: step, name: "open-question", value: JSON.stringify({ id: "r2", text: "changes product behavior" }) })
      } finally {
        db.close()
      }
      const parked = await orcOk(fixture, ["beat"])
      expect(parked).toContain("parked orc-1 on orc/orc-1 for the captain's answer to r2")
      expect(parked).not.toContain("closed orc-1")
      const backlog: unknown = JSON.parse(await orcOk(fixture, ["backlog", "--json"]))
      const task = typeof backlog === "object" && backlog !== null && "tasks" in backlog && Array.isArray(backlog.tasks) ? backlog.tasks[0] : null
      expect(task).toMatchObject({
        id: "orc-1",
        status: "new",
        parked: { branch: "orc/orc-1", questions: [{ id: "r2", text: "changes product behavior", answer: null }] }
      })
      expect(await orcOk(fixture, ["backlog", "answer", "orc-1", "r2=Keep the flag"])).toBe("answered r2 on orc-1, so the beat resumes it on orc/orc-1\n")
      await rm(join(fixture.pueue, "add-args"), { force: true })
      expect(await orcOk(fixture, ["beat"])).toContain("started orc-1")
      const added = await queuedArgs(fixture)
      expect(added?.slice(added.indexOf("--answer"), added.indexOf("--answer") + 2)).toEqual(["--answer", "r2=Keep the flag"])
    })
  }, runnerTimeout)
})
