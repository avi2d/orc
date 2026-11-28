import { describe, expect, test } from "bun:test"
import { readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import type { OpenQuestion } from "../../packages/run/src/entities/review-gate/index"
import type { PueueStatus } from "../../packages/run/src/shared/process/pueue-status"
import { loginProvider, withNoSandboxFixture, writeConfig, writeScript } from "./no-sandbox-fixture"
import { backlogTaskOne, beatWith, refuseOnQuestions, startOnLinux } from "./parked-helpers"
import { binPath, fakeQuota, orcOk, queuedArgs, runnerTimeout, withFixture, type Fixture } from "./runner-helpers"

const failedRunAsking = async (fixture: Fixture, stepName: string, question: { readonly id: string; readonly text: string }): Promise<string> => {
  await startOnLinux(fixture)
  await refuseOnQuestions(fixture, [question], stepName)
  return orcOk(fixture, ["beat"])
}

const parksWith = async (fixture: Fixture, parked: string, question: Pick<OpenQuestion, "id" | "text" | "blocks" | "options" | "recommendation">): Promise<void> => {
  expect(parked).toContain(`parked orc-1 on orc/orc-1 for the captain's answer to ${question.id}`)
  expect(parked).not.toContain("closed orc-1")
  expect(await backlogTaskOne(fixture)).toMatchObject({
    id: "orc-1",
    status: "new",
    parked: { branch: "orc/orc-1", questions: [{ ...question, answer: null }] }
  })
}

describe("an ask-user finding parks as a question", () => {
  test("an unanswered ask-user finding parks with its text and resumes with its answer instead of closing failed", async () => {
    await withFixture(async (fixture: Fixture) => {
      const question = { id: "r2", text: "changes product behavior" }
      await parksWith(fixture, await failedRunAsking(fixture, "no-mistakes", question), question)
      expect(await orcOk(fixture, ["backlog", "answer", "orc-1", "r2=Keep the flag"])).toBe("answered r2 on orc-1, so the beat resumes it on orc/orc-1\n")
      await rm(join(fixture.pueue, "add-args"), { force: true })
      expect(await orcOk(fixture, ["beat"])).toContain("started orc-1")
      const added = await queuedArgs(fixture)
      expect(added?.slice(added.indexOf("--answer"), added.indexOf("--answer") + 2)).toEqual(["--answer", "r2=Keep the flag"])
    })
  }, runnerTimeout)
})

const setQueueStatus = (fixture: Fixture, id: number, status: PueueStatus): Promise<void> =>
  writeFile(join(fixture.pueue, "status.json"), JSON.stringify({
    tasks: { [id]: { id, label: fixture.home + " orc-1", group: "orc", path: fixture.checkout, status } },
    groups: {}
  }))

const dispatchCommand = async (fixture: Fixture): Promise<ReadonlyArray<string>> => {
  const queued = await queuedArgs(fixture)
  const separator = queued?.indexOf("--") ?? -1
  if (queued === null || separator === -1) throw new Error("pueue captured no run command")
  await rm(join(fixture.pueue, "add-args"))
  return queued.slice(separator + 1)
}

const runDispatch = async (fixture: Fixture, command: ReadonlyArray<string>): Promise<string> => {
  const proc = Bun.spawn([...command], { cwd: fixture.checkout, env: fixture.env, stdout: "pipe", stderr: "inherit" })
  const [stdout, exit] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
  if (exit === 0) throw new Error("the fixture run should stop before opening a PR: " + stdout)
  return stdout
}

const allowanceCases = [
  { name: "low allowance", context: "generate-assets read 12 percent of the Codex week, below its 20 percent threshold." },
  { name: "missing allowance", context: "generate-assets found no usable reading for the Codex weekly allowance." }
]

for (const { name, context } of allowanceCases) {
  test(`${name} blocks image work, parks with the orc_ask choices, and resumes the same session exactly once after the answer`, async () => {
    await withFixture(async (queue) => withNoSandboxFixture(async (worker) => {
      const fixture = { ...queue, checkout: worker.repo, env: { ...worker.env, ...queue.env, PATH: worker.fakeBin + ":" + queue.env.PATH, ORC_ANSWER_WAIT_SECONDS: "2" } }
      const piFixture = fileURLToPath(new URL("../fixtures/runner/allowance-pi.ts", import.meta.url))
      await writeScript(join(worker.fakeBin, "pi"), [`exec ${JSON.stringify(process.execPath)} ${JSON.stringify(piFixture)} ${JSON.stringify(worker.fakeBin)} "$@"`])
      const ask = {
        question: "How should the design task proceed without image generation?",
        context,
        blocks: true,
        options: [
          { text: "Retry the allowance check", outcome: "The worker checks for an allowance reading at or above 20 percent" },
          { text: "Use existing images", outcome: "The worker makes the design without calling Codex" }
        ],
        recommendation: "Retry the allowance check"
      }
      await writeFile(join(worker.fakeBin, "allowance-question.json"), JSON.stringify(ask))
      await writeConfig(fixture.env, {
        providers: [loginProvider],
        models: { implementer: "acme-go/coder-1", fixer: "acme-go/coder-1" },
        heavy: { through: ["env"], limit: "none" }
      })
      await writeFile(join(fixture.home, "backlog", "projects.json"), JSON.stringify({ projects: [{ name: "orc", checkouts: { linux: fixture.checkout } }] }))
      await fakeQuota(fixture)
      await beatWith(fixture, {
        machines: [{ name: "linux", slots: 1, start: [process.execPath, binPath, "runner", "start"] }],
        quota: { provider: "acme-go", command: ["orc-quota"], accounts: [{ name: "main", kind: "none" }] }
      })
      const command = await dispatchCommand(fixture)
      const start = new Date().toISOString()
      const stopped = await runDispatch(fixture, command)
      expect(stopped).toContain("no answer to its question ask-1 came in time")
      expect(await readFile(join(worker.fakeBin, "ask-reply"), "utf8")).toContain("No answer to ask-1 came in time.")
      await setQueueStatus(fixture, 77, { Done: { start, end: new Date().toISOString(), result: { Failed: 1 } } })
      await parksWith(fixture, await orcOk(fixture, ["beat"]), {
        id: "ask-1",
        blocks: true,
        text: `${ask.question}\nContext: ${context}\nA) Retry the allowance check\n   Leads to: The worker checks for an allowance reading at or above 20 percent\nB) Use existing images\n   Leads to: The worker makes the design without calling Codex\nRecommended: A) Retry the allowance check`,
        options: ask.options,
        recommendation: ask.recommendation
      })
      expect(await orcOk(fixture, ["beat"])).toContain("waits orc-1: parked on orc/orc-1 for the captain's answer to ask-1")
      const queued = Bun.file(join(fixture.pueue, "added-tasks"))
      const firstRun = `${fixture.home} orc-1 orc 77\n`
      const work = Bun.file(join(worker.fakeBin, "image-work"))
      expect(await queued.text()).toBe(firstRun)
      expect(await work.exists()).toBe(false)

      await orcOk(fixture, ["backlog", "answer", "orc-1", "ask-1=Retry the allowance check"])
      expect(await orcOk(fixture, ["beat"])).toContain("started orc-1")
      const resume = await dispatchCommand(fixture)
      await setQueueStatus(fixture, 78, { Queued: {} })
      expect(await orcOk(fixture, ["beat"])).not.toContain("started orc-1")
      await runDispatch(fixture, resume)
      expect(await queued.text()).toBe(firstRun + `${fixture.home} orc-1 orc 78\n`)
      expect(await work.text()).toBe("resumed with answer\n")
    }))
  }, runnerTimeout)
}
