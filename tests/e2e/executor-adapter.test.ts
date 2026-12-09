import { expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect } from "effect"
import { attemptById, attemptObjectId, closeQuestions, finishAttempt, openExecutor, readQuestionAnswers, registerQuestions } from "../../packages/run/src/entities/executor/index"
import { exchangeExecutor } from "../../packages/run/src/features/queueing-a-task/index"
import { type AdapterRequestV1, decodeAdapterResponse } from "../../packages/run/src/shared/dispatch-contract/index"
import type { PueueStatus, PueueTask } from "../../packages/run/src/shared/process/index"
import { binPath, type Fixture, queuedArgs, runnerTimeout, runOrc, withFixture } from "./runner-helpers"

type Request = typeof AdapterRequestV1.Type
type Command = Request["commands"][number]

const attempt = (homeId = "west", taskId = "demo-7", attemptId = "first") => ({
  schema: "orc.command-key.v1", homeId, taskId, attemptId, action: "enqueue"
} as const)

const enqueue = (fixture: Fixture, key = attempt()): Extract<Command, { kind: "execute" }> => ({
  kind: "execute", operation: "enqueue", key,
  input: { checkout: fixture.checkout, provider: "pi", body: "Check the queue." }
})

const answer = (key: ReturnType<typeof attempt>, action: string, questionRevision: number, words: string): Command => ({
  kind: "answer-question", key: { ...key, action },
  questionId: "branch", questionRevision, words
})

const request = (commands: Request["commands"], queries: Request["queries"] = []): Request =>
  ({ schema: "orc.adapter.request.v1", commands, queries })

const exchange = async (fixture: Fixture, commands: Request["commands"], queries: Request["queries"] = [], env: Record<string, string> = {}) => {
  const result = await runOrc(fixture, ["runner", "queue"], env, JSON.stringify(request(commands, queries)))
  if (result.exitCode !== 0) throw new Error("orc runner queue exited " + result.exitCode + ": " + result.stderr)
  return Effect.runPromise(decodeAdapterResponse(result.stdout))
}

const machine = async (fixture: Fixture) => {
  const west = join(fixture.dir, "west")
  const east = join(fixture.dir, "east")
  await Promise.all([mkdir(west), mkdir(east)])
  await writeFile(join(fixture.home, "machine.json"), JSON.stringify({ slots: 2, homes: { west: { path: west, slots: 1 }, east: { path: east, slots: 1 } } }))
}

const added = async (fixture: Fixture) =>
  (await readFile(join(fixture.pueue, "added-tasks"), "utf8")).trim().split("\n")

const jobStatus = async (fixture: Fixture, status: PueueStatus) => {
  const [entry] = await added(fixture)
  const [label, group] = entry.split(" ")
  await writeFile(join(fixture.pueue, "status.json"), JSON.stringify({
    tasks: { 77: { id: 77, group, label, path: fixture.checkout, status } }
  }))
}

const offlineEnv = async (fixture: Fixture) => {
  const wrapper = join(fixture.dir, "offline")
  await mkdir(wrapper)
  await writeFile(join(wrapper, "pueue"), "#!/bin/sh\nexit 69\n", { mode: 0o755 })
  return { PATH: wrapper + ":" + fixture.env["PATH"] }
}

const askQuestion = async (fixture: Fixture, deadline: number | null) => {
  const key = attempt()
  await exchange(fixture, [enqueue(fixture, key)])
  const launch = { dir: fixture.home, id: attemptObjectId(key) }
  await Effect.runPromise(registerQuestions(launch, [{ id: "branch", text: "Which branch?", deadline }]))
  return { key, launch }
}

test("does not enqueue a second job when the add reply or its queue entry is lost", async () => {
  await withFixture(async (fixture) => {
    await machine(fixture)
    const wrapper = join(fixture.dir, "lose-reply")
    await mkdir(wrapper)
    await writeFile(join(wrapper, "pueue"), [
      "#!/bin/sh",
      'if [ "$1" = add ]; then "$PUEUE_BEHIND" "$@" >/dev/null || exit 1; exit 69; fi',
      'exec "$PUEUE_BEHIND" "$@"',
      ""
    ].join("\n"), { mode: 0o755 })
    const key = attempt()
    const command = enqueue(fixture, key)
    const first = await exchange(fixture, [command], [], { PATH: wrapper + ":" + fixture.env["PATH"], PUEUE_BEHIND: join(fixture.dir, "bin", "pueue") })
    expect(first.results[0]?.outcome.status).toBe("unknown")
    expect((await exchange(fixture, [command])).results[0]?.outcome.status).toBe("unknown")
    expect((await added(fixture)).length).toBe(1)

    const [entry] = await added(fixture)
    const [label, group] = entry.split(" ")
    await writeFile(join(fixture.pueue, "status.json"), JSON.stringify({
      tasks: { 77: { id: 77, group, label, path: fixture.checkout, status: { Queued: {} } } }
    }))
    const query = { kind: "attempt", objectId: attemptObjectId(key) }
    const resolved = await exchange(fixture, [command], [query])
    expect(resolved.results[0]?.outcome).toEqual({ status: "confirmed", value: { queueId: "77" } })
    expect(resolved.observations[0]?.reading).toMatchObject({ status: "fresh", value: { queueId: "77", state: "queued" } })

    await writeFile(join(fixture.pueue, "status.json"), '{"tasks":{}}')
    const removed = await exchange(fixture, [enqueue(fixture, { ...key, attemptId: "second" })], [query])
    expect(removed.observations[0]?.reading.status).toBe("unknown")
    expect(removed.results[0]?.outcome.status).toBe("rejected")
    expect((await added(fixture)).length).toBe(1)

    await writeFile(join(fixture.pueue, "status.json"), JSON.stringify({
      tasks: { 77: { id: 77, group, label, path: fixture.checkout, status: { Done: { start: "2026-12-08T10:00:00Z", end: "2026-12-08T10:01:00Z", result: "Success" } } } }
    }))
    expect((await exchange(fixture, [], [query])).observations[0]?.reading).toMatchObject({ status: "fresh", value: { state: "finished", outcome: "succeeded" } })
    await writeFile(join(fixture.pueue, "status.json"), '{"tasks":{}}')
    const finished = await exchange(fixture, [enqueue(fixture, attempt("west", "demo-7", "second"))], [query])
    expect(finished.results[0]?.outcome.status).toBe("confirmed")
    expect(finished.observations[0]?.reading).toMatchObject({ status: "fresh", value: { state: "finished", queueId: "77" } })
  })
}, runnerTimeout)

for (const outcome of ["succeeded", "failed", "stopped"] as const) {
  test("does not reuse a persisted " + outcome + " timestamp on later attempt queries", async () => {
    await withFixture(async (fixture) => {
      await machine(fixture)
      const key = attempt()
      await exchange(fixture, [enqueue(fixture, key)])
      await jobStatus(fixture, { Running: { start: "2026-12-08T10:00:00Z" } })
      const id = attemptObjectId(key)
      const query = { kind: "attempt", objectId: id }
      expect((await exchange(fixture, [], [query])).observations[0]?.reading).toMatchObject({
        status: "fresh", value: { state: "running", queueId: "77" }
      })
      const saved = await Effect.runPromise(openExecutor(fixture.home, (executor) => Effect.gen(function*() {
        yield* finishAttempt(executor.db, id, outcome, 150)
        return yield* attemptById(executor.db, id)
      })).pipe(Effect.provide(BunServices.layer)))
      expect(saved).toMatchObject({ outcome, observed_at: 150 })
      await writeFile(join(fixture.pueue, "status.json"), '{"tasks":{}}')
      const offline = await offlineEnv(fixture)

      for (const env of [{}, offline]) {
        const before = Date.now()
        const reading = (await exchange(fixture, [], [query], env)).observations[0]?.reading
        expect(reading).toMatchObject({
          status: "fresh", value: { state: "finished", outcome, queueId: "77", runId: null }
        })
        if (reading.status !== "fresh") throw new Error("Expected a fresh terminal reading")
        expect(reading.observedAt).toBeGreaterThanOrEqual(before)
        expect(reading.observedAt).toBeLessThanOrEqual(Date.now())
      }
      const persisted = await Effect.runPromise(openExecutor(fixture.home, (executor) =>
        attemptById(executor.db, id)).pipe(Effect.provide(BunServices.layer)))
      expect(persisted).toEqual(saved)
    })
  }, runnerTimeout)
}

test("does not reserve an offline attempt or hide a confirmed receipt during an outage", async () => {
  await withFixture(async (fixture) => {
    await machine(fixture)
    const offline = await offlineEnv(fixture)
    const first = enqueue(fixture)
    expect((await exchange(fixture, [first], [], offline)).results[0]?.outcome.status).toBe("rejected")
    expect(await readFile(join(fixture.pueue, "added-tasks"), "utf8").catch(() => null)).toBeNull()

    const next = enqueue(fixture, attempt("west", "demo-7", "second"))
    expect((await exchange(fixture, [next])).results[0]?.outcome).toEqual({ status: "confirmed", value: { queueId: "77" } })
    expect((await exchange(fixture, [next], [], offline)).results[0]?.outcome).toEqual({ status: "confirmed", value: { queueId: "77" } })
    const differentAction = { ...next, key: { ...next.key, action: "another-enqueue" } }
    expect((await exchange(fixture, [differentAction], [], offline)).results[0]?.outcome.status).toBe("rejected")
    expect((await added(fixture)).length).toBe(1)
  })
}, runnerTimeout)

test("does not let homes share a label or reserved slot during duplicate submission", async () => {
  await withFixture(async (fixture) => {
    await machine(fixture)
    const west = enqueue(fixture)
    const [one, repeated] = await Promise.all([exchange(fixture, [west]), exchange(fixture, [west])])
    const two = await exchange(fixture, [enqueue(fixture, attempt("east"))])
    expect(one.results[0]?.outcome.status).toMatch(/^(confirmed|unknown)$/)
    expect(repeated.results[0]?.outcome.status).toMatch(/^(confirmed|unknown)$/)
    expect(two.results[0]?.outcome.status).toBe("confirmed")
    const jobs = await added(fixture)
    expect(jobs).toHaveLength(2)
    expect(new Set(jobs.map((entry) => entry.split(" ")[0])).size).toBe(2)
    expect((await exchange(fixture, [enqueue(fixture, attempt("west", "demo-8")), enqueue(fixture, attempt("east", "demo-8"))])).results.map(({ outcome }) => outcome.status)).toEqual(["rejected", "rejected"])
  })
}, runnerTimeout)

test("does not start a repeated Pueue command or reuse another home's branch", async () => {
  await withFixture(async (fixture) => {
    await machine(fixture)
    const queueRun = async (homeId: string) => {
      await exchange(fixture, [enqueue(fixture, attempt(homeId))])
      const argv = await queuedArgs(fixture) ?? []
      const branch = argv[argv.indexOf("--branch") + 1]
      const executable = argv.slice(argv.indexOf("--") + 1)
      expect(executable[0]).toBe("env")
      return { executable, branch }
    }
    const west = await queueRun("west")
    const east = await queueRun("east")
    expect(west.branch).toBeDefined()
    expect(east.branch).toBeDefined()
    expect(west.branch).not.toBe(east.branch)
    await writeFile(join(fixture.dir, "west", "config.json"), "not JSON")
    const run = async () => {
      const result = Bun.spawn(west.executable, { cwd: fixture.checkout, env: { ...process.env, ...fixture.env }, stdout: "ignore", stderr: "pipe" })
      const [stderr, code] = await Promise.all([new Response(result.stderr).text(), result.exited])
      expect(code).not.toBe(0)
      return stderr
    }
    expect(await run()).toContain("config.json")
    expect(await run()).toContain("already started or finished")
  })
}, runnerTimeout)

test("does not deliver an old or cross-home answer when a question is replaced", async () => {
  await withFixture(async (fixture) => {
    await machine(fixture)
    const key = attempt()
    await exchange(fixture, [enqueue(fixture, key), enqueue(fixture, attempt("east"))])
    const launch = { dir: fixture.home, id: attemptObjectId(key) }
    const ask = (text: string) => Effect.runPromise(registerQuestions(launch, [{ id: "branch", text, deadline: null }]))
    await ask("Which branch first?")
    await jobStatus(fixture, { Running: { start: "2026-12-08T10:00:00Z" } })
    const first = answer(key, "first-answer", 1, "Use main.")
    expect((await exchange(fixture, [first])).results[0]?.outcome.status).toBe("confirmed")
    await ask("Which branch now?")
    const stale = answer(key, "late-answer", 1, "Do not use this.")
    const wrongHome = answer(attempt("east"), "different-home", 2, "Do not use this either.")
    const current = answer(key, "fresh-answer", 2, "Use the release branch.")
    expect((await exchange(fixture, [first, stale, wrongHome, current])).results.map(({ outcome }) => outcome.status)).toEqual(["confirmed", "rejected", "rejected", "confirmed"])
    expect(await Effect.runPromise(readQuestionAnswers(launch))).toEqual([{ question: "branch", answer: "Use the release branch.", decider: "owner" }])
  })
}, runnerTimeout)

for (const result of ["Success", "Killed", { Failed: 1 }] as const) {
  for (const blocking of [false, true]) {
    test("does not confirm an answer-only request after " + JSON.stringify(result) + " for a " + (blocking ? "blocking" : "non-blocking") + " question", async () => {
      await withFixture(async (fixture) => {
        await machine(fixture)
        const { key, launch } = await askQuestion(fixture, blocking ? Date.now() + runnerTimeout : null)
        const [entry] = await added(fixture)
        const [label, group] = entry.split(" ")
        const status = (value: PueueStatus) => writeFile(join(fixture.pueue, "status.json"), JSON.stringify({
          tasks: { 77: { id: 77, group, label, path: fixture.checkout, status: value } }
        }))
        const query = { kind: "attempt", objectId: launch.id }
        await status({ Running: { start: "2026-12-08T10:00:00Z" } })
        expect((await exchange(fixture, [], [query])).observations[0]?.reading).toMatchObject({
          status: "fresh", value: { questions: [{ questionId: "branch", questionRevision: 1 }] }
        })
        await status({ Done: { start: "2026-12-08T10:00:00Z", end: "2026-12-08T10:01:00Z", result } })
        expect((await exchange(fixture, [answer(key, "late-answer", 1, "Use main.")])).results[0]?.outcome.status).toBe("rejected")
        expect(await Effect.runPromise(readQuestionAnswers(launch))).toEqual([])
        expect((await exchange(fixture, [], [query])).observations[0]?.reading).toMatchObject({
          status: "fresh", value: { state: "finished" }
        })
      })
    }, runnerTimeout)
  }
}

test("does not abort valid commands or observations for invalid enqueue data", async () => {
  await withFixture(async (fixture) => {
    await machine(fixture)
    const west = enqueue(fixture)
    await exchange(fixture, [west])
    await jobStatus(fixture, { Running: { start: "2026-12-08T10:00:00Z" } })
    const east = enqueue(fixture, attempt("east"))
    const input = { checkout: fixture.checkout, provider: "pi", body: "Check the queue." }
    const commands: Request["commands"] = [
      west,
      { ...east, input: { ...input, kind: "bogus" } },
      { ...east, input: { ...input, extra: true } },
      enqueue(fixture, attempt("east", "../demo-8")),
      { ...east, input: { checkout: fixture.checkout, provider: "pi" } },
      east
    ]
    const query = { kind: "attempt", objectId: attemptObjectId(attempt()) }
    const reply = await exchange(fixture, commands, [query])
    expect(reply.results.map(({ key }) => key)).toEqual(commands.map(({ key }) => key))
    expect(reply.results.map(({ outcome }) => outcome.status)).toEqual(["confirmed", "rejected", "rejected", "rejected", "rejected", "confirmed"])
    expect(reply.observations[0]?.reading).toMatchObject({ status: "fresh", value: { state: "running", queueId: "77" } })
    expect(await added(fixture)).toHaveLength(2)
  })
}, runnerTimeout)

for (const [previous, configured] of [[1, 3], [3, 2], [2, 2]] as const) {
  const name = previous === configured ? "does not reset an unchanged executor limit or change it on a receipt retry"
    : "does not keep an executor limit of " + previous + " when machine.json requires " + configured
  test(name, async () => {
    await withFixture(async (fixture) => {
      await machine(fixture)
      await writeFile(join(fixture.home, "machine.json"), JSON.stringify({
        slots: configured, homes: { west: { path: join(fixture.dir, "west"), slots: 1 }, east: { path: join(fixture.dir, "east"), slots: 1 } }
      }))
      await writeFile(join(fixture.pueue, "groups.json"), JSON.stringify({
        default: { status: "Running", parallel_tasks: 7 },
        orc: { status: "Running", parallel_tasks: 4 },
        "orc-executor": { status: "Running", parallel_tasks: previous }
      }))
      const command = enqueue(fixture)
      expect((await exchange(fixture, [command])).results[0]?.outcome.status).toBe("confirmed")
      const calls = () => readFile(join(fixture.pueue, "parallel-calls"), "utf8").catch(() => "")
      const expected = previous === configured ? "" : "parallel\n" + configured + "\n--group\norc-executor\n"
      expect(await calls()).toBe(expected)
      await writeFile(join(fixture.home, "machine.json"), JSON.stringify({
        slots: 4, homes: { west: { path: join(fixture.dir, "west"), slots: 1 } }
      }))
      expect((await exchange(fixture, [command])).results[0]?.outcome).toEqual({ status: "confirmed", value: { queueId: "77" } })
      expect(await calls()).toBe(expected)
      expect(await added(fixture)).toHaveLength(1)
    })
  }, runnerTimeout)
}

const queueEvidence = {
  offline: (job: PueueTask) => ({ 77: job }),
  missing: () => ({}),
  "wrong-label": (job: PueueTask) => ({ 77: { ...job, label: "another-attempt" } }),
  "wrong-group": (job: PueueTask) => ({ 77: { ...job, group: "orc" } }),
  "wrong-id": (job: PueueTask) => ({ 78: { ...job, id: 78 } }),
  duplicate: (job: PueueTask) => ({ 77: job, 78: { ...job, id: 78 } }),
  queued: (job: PueueTask) => ({ 77: { ...job, status: { Queued: {} } } }),
  stashed: (job: PueueTask) => ({ 77: { ...job, status: { Stashed: {} } } }),
  locked: (job: PueueTask) => ({ 77: { ...job, status: { Locked: {} } } }),
  malformed: (job: PueueTask) => ({ 77: { ...job, status: { Unrecognized: {} } } })
} as const

const answerStatus = async (fixture: Fixture, command: Command, env: Record<string, string> = {}, queries: Request["queries"] = []) =>
  (await exchange(fixture, [command], queries, env)).results[0]?.outcome.status

for (const [evidence, tasksFor] of Object.entries(queueEvidence)) {
  test("does not confirm or store a new answer with " + evidence + " queue evidence", async () => {
    await withFixture(async (fixture) => {
      await machine(fixture)
      const { key, launch } = await askQuestion(fixture, null)
      await jobStatus(fixture, { Running: { start: "2026-12-08T10:00:00Z" } })
      const query = { kind: "attempt", objectId: launch.id }
      expect((await exchange(fixture, [], [query])).observations[0]?.reading).toMatchObject({
        status: "fresh", value: { questions: [{ questionId: "branch", questionRevision: 1 }] }
      })
      const [entry] = await added(fixture)
      const [label, group] = entry.split(" ")
      const job = { id: 77, label, group, path: fixture.checkout, status: { Running: { start: "2026-12-08T10:00:00Z" } } }
      await writeFile(join(fixture.pueue, "status.json"), JSON.stringify({ tasks: tasksFor(job) }))
      const offline = await offlineEnv(fixture)
      const command = answer(key, "first-answer", 1, "Use main.")
      expect(await answerStatus(fixture, command, evidence === "offline" ? offline : {}, [query])).toBe("unknown")
      expect(await Effect.runPromise(readQuestionAnswers(launch))).toEqual([])
      expect(await answerStatus(fixture, answer(key, "stale", 2, "No."), offline)).toBe("rejected")
      expect(await answerStatus(fixture, answer(attempt("east"), "foreign", 1, "No."), offline)).toBe("rejected")

      await jobStatus(fixture, { Paused: { start: "2026-12-08T10:00:00Z" } })
      expect(await answerStatus(fixture, command)).toBe("confirmed")
      expect(await Effect.runPromise(readQuestionAnswers(launch))).toEqual([{ question: "branch", answer: "Use main.", decider: "owner" }])
      expect(await answerStatus(fixture, command, offline)).toBe("confirmed")
      expect(await answerStatus(fixture, answer(key, "first-answer", 1, "Different."), offline)).toBe("rejected")
      await jobStatus(fixture, { Done: { start: "2026-12-08T10:00:00Z", end: "2026-12-08T10:01:00Z", result: "Success" } })
      expect(await answerStatus(fixture, command)).toBe("confirmed")
      expect(await answerStatus(fixture, command, offline)).toBe("confirmed")
    })
  }, runnerTimeout)
}

test("does not accept closed or expired question revisions during an outage", async () => {
  await withFixture(async (fixture) => {
    await machine(fixture)
    const { key, launch } = await askQuestion(fixture, Date.now() - 1)
    const offline = await offlineEnv(fixture)
    expect((await exchange(fixture, [answer(key, "expired", 1, "No.")], [], offline)).results[0]?.outcome.status).toBe("rejected")
    await Effect.runPromise(registerQuestions(launch, [{ id: "branch", text: "Which branch now?", deadline: null }]))
    await Effect.runPromise(closeQuestions(launch, ["branch"]))
    expect((await exchange(fixture, [answer(key, "closed", 2, "No.")], [], offline)).results[0]?.outcome.status).toBe("rejected")
    expect(await Effect.runPromise(readQuestionAnswers(launch))).toEqual([])
  })
}, runnerTimeout)

test("does not treat a response for another key as evidence of acceptance", async () => {
  await withFixture(async (fixture) => {
    const command = enqueue(fixture)
    const wrongKey = attempt("east")
    const output = JSON.stringify({ schema: "orc.adapter.response.v1", observations: [], results: [{ key: wrongKey, outcome: { status: "confirmed", value: { queueId: "77" } } }] })
    const invalidReach = [process.execPath, "-e", "console.log(" + JSON.stringify(output) + ")"] as const
    const wrong = await Effect.runPromise(exchangeExecutor(invalidReach, request([command])).pipe(Effect.provide(BunServices.layer)))
    expect(wrong.results[0]).toMatchObject({ key: command.key, outcome: { status: "unknown" } })

    await machine(fixture)
    const reach = ["env", "ORC_HOME=" + fixture.home, "PATH=" + fixture.env["PATH"], "PUEUE_STATE=" + fixture.pueue, process.execPath, binPath] as const
    const forwarded = await Effect.runPromise(exchangeExecutor(reach, request([command])).pipe(Effect.provide(BunServices.layer)))
    expect(forwarded.results[0]?.outcome).toEqual({ status: "confirmed", value: { queueId: "77" } })
  })
}, runnerTimeout)
