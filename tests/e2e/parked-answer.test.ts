import { describe, expect, test } from "bun:test"
import { chmod, readdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect } from "effect"
import { insertSignal, insertStep, openDatabase } from "../../packages/run/src/entities/run-history/index"
import { type Fixture, isRecord, mainToken, orcOk, queuedArgs, runnerTimeout, runOrc, withFixture } from "./runner-helpers"
import { askWhileRunning, backlogTaskOne, configureLinux, firstAsking, refuseOnQuestions, startOnLinux } from "./parked-helpers"

const queuedSince = (fixture: Fixture): Promise<string | null> => readFile(join(fixture.pueue, "add-args"), "utf8").catch(() => null)

describe("a parked run", () => {
  test("a run refused on open questions parks on its branch instead of closing failed or starting again unanswered", async () => {
    await withFixture(async (fixture) => {
      await startOnLinux(fixture)
      await refuseOnQuestions(fixture)
      const parked = await orcOk(fixture, ["beat"])
      expect(parked).toContain("parked orc-1 on orc/orc-1 for the owner's answer to question-4, question-5")
      expect(parked).not.toContain("closed orc-1")
      expect(await backlogTaskOne(fixture)).toMatchObject({
        id: "orc-1",
        status: "new",
        parked: {
          branch: "orc/orc-1",
          questions: [{ id: "question-4", text: "Which retries are allowed?", answer: null }, { id: "question-5", text: "", answer: null }]
        }
      })
      expect(await orcOk(fixture, ["beat"])).toContain("waits orc-1: parked on orc/orc-1 for the owner's answer to question-4, question-5")
      expect(await queuedSince(fixture)).toBeNull()
    })
  }, runnerTimeout)

  test("a parked line names the decider's questions as the decider's, not the owner's", async () => {
    await withFixture(async (fixture) => {
      await startOnLinux(fixture)
      await writeFile(join(fixture.home, "config.json"), JSON.stringify({ providers: [], models: { decider: "acme/small" } }))
      const pi = join(fixture.dir, "bin", "pi")
      const answer = JSON.stringify({ decision: "answer", answer: "Two retries", rule: "When a question names a recommended option and the question is not on the never list, answer with that option even when it picks between product choices the intent leaves open or you are not sure.", reason: "the intent says twice" })
      const escalate = JSON.stringify({ decision: "escalate", reason: "only the owner knows" })
      await writeFile(pi, "#!/bin/sh\nif grep -q 'stopped on, question-4' ; then printf '%s\\n' '" + answer + "' ; else printf '%s\\n' '" + escalate + "' ; fi\n")
      await chmod(pi, 0o755)
      await refuseOnQuestions(fixture, [{ id: "question-4", text: "Which retries are allowed?\nRecommended: Two retries" }, { id: "question-5", text: "" }])
      expect(await orcOk(fixture, ["beat"])).toContain("parked orc-1 on orc/orc-1 for the owner's answer to question-5 and the decider's answer to question-4")
    })
  }, runnerTimeout)

  test("a later beat's waits line names a question the decider is still deciding as the decider's, not the owner's", async () => {
    await withFixture(async (fixture) => {
      await startOnLinux(fixture)
      await refuseOnQuestions(fixture)
      await orcOk(fixture, ["beat"])
      const folder = join(fixture.home, "backlog", "attention")
      const name = (await readdir(folder)).find((entry) => entry.startsWith("orc-1.question-4."))
      if (name === undefined) {
        throw new Error("no attention item holds question-4")
      }
      const item: unknown = JSON.parse(await readFile(join(folder, name), "utf8"))
      if (!isRecord(item)) {
        throw new Error(name + " holds no item")
      }
      const { decision: _decision, ...rest } = item
      await writeFile(join(folder, name), JSON.stringify({ ...rest, owner: "decider", deciding: { at: new Date().toISOString() } }))
      const beat = await orcOk(fixture, ["beat"])
      expect(beat).toContain("waits orc-1: parked on orc/orc-1 for the owner's answer to question-5 and the decider's answer to question-4")
      expect(await backlogTaskOne(fixture)).toMatchObject({ wait: "parked on orc/orc-1 for the owner's answer to question-5 and the decider's answer to question-4" })
    })
  }, runnerTimeout)

  test("a partial answer keeps the rest parked, and the full answer resumes the same branch with every --answer instead of a fresh run", async () => {
    await withFixture(async (fixture) => {
      await startOnLinux(fixture)
      await refuseOnQuestions(fixture)
      await orcOk(fixture, ["beat"])
      expect(await orcOk(fixture, ["backlog", "answer", "orc-1", "question-4=Two retries, then stop"])).toBe("answered question-4 on orc-1, and it stays parked for question-5\n")
      expect(await orcOk(fixture, ["beat"])).toContain("waits orc-1: parked on orc/orc-1 for the owner's answer to question-5")
      expect(await queuedSince(fixture)).toBeNull()
      expect(await orcOk(fixture, ["backlog", "answer", "orc-1", "question-5=Only", "the", "wide", "scope"])).toBe("answered question-5 on orc-1, so the beat resumes it on orc/orc-1\n")
      expect(await orcOk(fixture, ["beat"])).toContain("started orc-1")
      const added = await queuedArgs(fixture)
      expect(added?.slice(added.indexOf("--branch"))).toEqual([
        "--branch", "orc/orc-1", "--sandbox", "none", "--provider", "acme", "--delivery", "orc",
        "--answer", "question-4=Two retries, then stop", "--answer", "question-5=Only the wide scope",
        "--token-file", mainToken
      ])
    })
  }, runnerTimeout)

  test("a run waiting at its gate gets the owner's answer from the next beat instead of parking for a new dispatch", async () => {
    await withFixture(async (fixture) => {
      await startOnLinux(fixture)
      const runDir = await askWhileRunning(fixture)
      expect(await orcOk(fixture, ["beat"])).toContain("asking orc-1 on linux: the run waits until 2026-11-02T10:50:00.000Z for the owner's answer to r2")
      expect(await backlogTaskOne(fixture)).toMatchObject({ id: "orc-1", status: "started", parked: { branch: "orc/orc-1", questions: [{ id: "r2", text: "Keep the old flag?", asked: firstAsking.asked, answer: null }] } })
      expect(await orcOk(fixture, ["backlog"])).toContain("orc-1 P0 orc on linux started asking (r2)")
      expect(await orcOk(fixture, ["backlog", "answer", "orc-1", "r2=Keep", "it", "behind", "a", "flag"])).toBe("answered r2 on orc-1, so the next beat hands it to the run waiting on orc/orc-1\n")
      const relayed = await orcOk(fixture, ["beat"])
      expect(relayed).toContain("handed r2 to the run of orc-1 on linux")
      expect(relayed).not.toContain("parked orc-1")
      expect(JSON.parse(await readFile(join(runDir, "answers.json"), "utf8"))).toEqual({ asking: firstAsking.asked, answers: [{ question: "r2", answer: "Keep it behind a flag", decider: "owner" }] })
      expect(await backlogTaskOne(fixture)).toMatchObject({ id: "orc-1", status: "started" })
      expect(await queuedSince(fixture)).toBeNull()
    })
  }, runnerTimeout)

  test("a wait on two questions answered apart hands both answers on the second relay instead of only the newest", async () => {
    await withFixture(async (fixture) => {
      await startOnLinux(fixture)
      const runDir = await askWhileRunning(fixture, { ...firstAsking, questions: [{ id: "r2", text: "Keep the old flag?" }, { id: "r3", text: "Drop the old docs?" }] })
      await orcOk(fixture, ["beat"])
      await orcOk(fixture, ["backlog", "answer", "orc-1", "r2=Keep it"])
      expect(await orcOk(fixture, ["beat"])).toContain("handed r2 to the run of orc-1 on linux")
      expect(await orcOk(fixture, ["beat"])).not.toContain("handed")
      await orcOk(fixture, ["backlog", "answer", "orc-1", "r3=Drop them"])
      expect(await orcOk(fixture, ["beat"])).toContain("handed r3 to the run of orc-1 on linux")
      expect(JSON.parse(await readFile(join(runDir, "answers.json"), "utf8"))).toEqual({
        asking: firstAsking.asked,
        answers: [{ question: "r2", answer: "Keep it", decider: "owner" }, { question: "r3", answer: "Drop them", decider: "owner" }]
      })
    })
  }, runnerTimeout)

  test("the backlog json shows each answer's words and time instead of how orc relayed it", async () => {
    await withFixture(async (fixture) => {
      await startOnLinux(fixture)
      await askWhileRunning(fixture)
      await orcOk(fixture, ["beat"])
      await orcOk(fixture, ["backlog", "answer", "orc-1", "r2=Keep it"])
      await orcOk(fixture, ["beat"])
      const task = await backlogTaskOne(fixture)
      expect(task).toMatchObject({ parked: { questions: [{ id: "r2", asked: firstAsking.asked, answer: { words: "Keep it" } }] } })
      if (!isRecord(task) || !isRecord(task.parked) || !Array.isArray(task.parked.questions)) {
        throw new Error("backlog task holds no parked questions")
      }
      const first = task.parked.questions[0]
      if (!isRecord(first)) {
        throw new Error("backlog task holds no parked question")
      }
      expect(Object.keys(first).sort()).toEqual(["answer", "asked", "blocks", "deciderOwns", "id", "text"])
      if (!isRecord(first.answer)) {
        throw new Error("parked question holds no answer")
      }
      expect(Object.keys(first.answer).sort()).toEqual(["at", "decider", "words"])
    })
  }, runnerTimeout)

  test("a question asked again after its answer was handed out asks anew instead of handing the old answer again", async () => {
    await withFixture(async (fixture) => {
      await startOnLinux(fixture)
      const runDir = await askWhileRunning(fixture)
      await orcOk(fixture, ["beat"])
      await orcOk(fixture, ["backlog", "answer", "orc-1", "r2=Keep", "it"])
      expect(await orcOk(fixture, ["beat"])).toContain("handed r2 to the run of orc-1 on linux")
      const reasking = { ...firstAsking, asked: "2026-11-02T11:20:00.000Z", until: "2026-11-02T11:50:00.000Z" }
      await writeFile(join(runDir, "asking.json"), JSON.stringify(reasking))
      const reasked = await orcOk(fixture, ["beat"])
      expect(reasked).toContain("asking orc-1 on linux")
      expect(reasked).not.toContain("handed r2")
      expect(await backlogTaskOne(fixture)).toMatchObject({ parked: { questions: [{ id: "r2", asked: reasking.asked, answer: null }] } })
      expect(await orcOk(fixture, ["backlog", "answer", "orc-1", "r2=Restore", "it"])).toBe("answered r2 on orc-1, so the next beat hands it to the run waiting on orc/orc-1\n")
      const relayed = await orcOk(fixture, ["beat"])
      expect(relayed).toContain("handed r2 to the run of orc-1 on linux")
      expect(JSON.parse(await readFile(join(runDir, "answers.json"), "utf8"))).toEqual({ asking: reasking.asked, answers: [{ question: "r2", answer: "Restore it", decider: "owner" }] })
    })
  }, runnerTimeout)

  test("an answer given as the wait ran out resumes the run with it instead of parking it unanswered", async () => {
    await withFixture(async (fixture) => {
      await startOnLinux(fixture)
      await askWhileRunning(fixture)
      await orcOk(fixture, ["beat"])
      await orcOk(fixture, ["backlog", "answer", "orc-1", "r2=Yes"])
      await writeFile(join(fixture.pueue, "status.json"), JSON.stringify({
        tasks: {
          "77": { id: 77, label: fixture.home + " orc-1", group: "orc", path: fixture.checkout, status: { Done: { start: "2026-11-02T10:00:00Z", end: "2026-11-02T10:55:00Z", result: { Failed: 1 } } } }
        },
        groups: {}
      }))
      const db = await Effect.runPromise(openDatabase(fixture.home).pipe(Effect.provide(BunServices.layer)))
      try {
        db.run("update runs set status = 'failed', ended = '2026-11-02T10:54:00.000Z' where id = 'run-1'")
        const step = insertStep(db, { runId: "run-1", name: "no-mistakes", attempt: 1, status: "failed", started: "2026-11-02T10:20:00.000Z", ended: "2026-11-02T10:54:00.000Z", agentFile: null, piSessionFile: null })
        insertSignal(db, { stepId: step, name: "open-question", value: JSON.stringify({ id: "r2", text: "Keep the old flag?" }) })
      } finally {
        db.close()
      }
      const beat = await orcOk(fixture, ["beat"])
      expect(beat).toContain("parked orc-1 on orc/orc-1\n")
      expect(beat).not.toContain("for the owner's answer to r2")
      expect(beat).toContain("started orc-1")
      const added = await queuedArgs(fixture)
      expect(added?.slice(added.indexOf("--answer"), added.indexOf("--answer") + 2)).toEqual(["--answer", "r2=Yes"])
    })
  }, runnerTimeout)

  test("a stale replacement guard rejects answering a newer question with a reused ID", async () => {
    await withFixture(async (fixture) => {
      await configureLinux(fixture)
      await orcOk(fixture, ["backlog", "add", "orc", "task.md"])
      const file = join(fixture.home, "backlog", "new", "orc-1.md")
      const original = (await readFile(file, "utf8")).replace(/^---\n/, "---\nparked_branch: orc/orc-1\n")
      const question = { id: "question-1", text: "Which dates?", asked_at: "2026-11-02T09:00:00.000Z" }
      const agent = { answer: "ISO dates", answered_at: "2026-11-02T09:05:00.000Z", decider: "agent", answered_by: "decider" }
      const parked = (value: typeof question & Partial<typeof agent>): string =>
        original.replace(/^---\n/, "---\nparked_questions: " + JSON.stringify([value]) + "\n")
      await writeFile(file, parked({ ...question, ...agent }))
      const told: unknown = JSON.parse(await orcOk(fixture, ["backlog", "thread", "orc-1", "--json"]))
      const answer = isRecord(told) && Array.isArray(told.entries)
        ? told.entries.find((line: unknown) => isRecord(line) && line.kind === "answer")
        : undefined
      if (!isRecord(answer) || !isRecord(answer.replacement) || typeof answer.replacement.revision !== "string") {
        throw new Error("Thread did not expose the agent answer revision")
      }
      const newer = parked({ ...question, asked_at: "2026-11-02T09:10:00.000Z" })
      await writeFile(file, newer)
      const result = await runOrc(fixture, ["backlog", "answer", "orc-1", "--replace-parked", answer.replacement.revision, "question-1=Local dates"])
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr).toContain("the parked question or answer changed")
      expect(await readFile(file, "utf8")).toBe(newer)
      expect(await backlogTaskOne(fixture)).toMatchObject({
        parked: { questions: [{ id: "question-1", asked: "2026-11-02T09:10:00.000Z", answer: null }] }
      })
    })
  }, runnerTimeout)

  test("an answer that names no parked question is refused instead of recorded", async () => {
    await withFixture(async (fixture) => {
      await startOnLinux(fixture)
      await refuseOnQuestions(fixture)
      await orcOk(fixture, ["beat"])
      const refused = await runOrc(fixture, ["backlog", "answer", "orc-1", "question-9=Yes"])
      expect(refused.exitCode).not.toBe(0)
      expect(refused.stderr).toContain("orc-1 is parked for the owner's answer to question-4, question-5, so answer one as <question-id>=<text>")
    })
  }, runnerTimeout)
})
