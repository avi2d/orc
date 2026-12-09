import { expect, test } from "bun:test"
import * as BunServices from "@effect/platform-bun/BunServices"
import { Effect } from "effect"
import type { DispatchStore } from "../../../packages/run/src/entities/dispatch-store/index"
import type { AdapterRequestV1, AdapterResponseV1 } from "../../../packages/run/src/shared/dispatch-contract/index"
import { answerQuestion } from "../../../packages/run/src/shared/dispatch-rules/index"
import { type DispatchPlacement, type DispatchRunner, runDispatchBeat } from "../../../packages/run/src/widgets/beat/index"
import { commit, homeFactory, ok, openStore, taskFor } from "./store-fixture"

type Request = typeof AdapterRequestV1.Type
type Reply = typeof AdapterResponseV1.Type
type Reading = Reply["observations"][number]["reading"]

const makeHome = homeFactory()
const runners = new Map<string, DispatchRunner>([
  ["west", { machine: "west", slots: 2, reach: ["west"] }],
  ["east", { machine: "east", slots: 2, reach: ["east"] }]
])
const placement: DispatchPlacement = {
  taskId: "sample-1", taskRevision: 1, runnerId: "west", confirmedFreeSlots: 2,
  prerequisites: "met", quota: "available", checkout: "/src/sample", provider: "openai", account: "test"
}
const unknown = { status: "unknown", reason: "No snapshot" } as const

const reply = (request: Request, reading: Reading, outcome: Reply["results"][number]["outcome"] = unknown): Reply => ({
  schema: "orc.adapter.response.v1",
  observations: request.queries.map((query) => ({ schema: "orc.observation.v1", ...query, reading })),
  results: request.commands.map(({ key }) => ({ key, outcome }))
})

const beat = (store: DispatchStore, placements: ReadonlyArray<DispatchPlacement>, onExchange: (runner: string, request: Request) => Reply) =>
  Effect.runPromise(runDispatchBeat(store, runners, placements, (reach, request) => Effect.sync(() => onExchange(reach[0], request)))
    .pipe(Effect.provide(BunServices.layer)))

const withStore = async (use: (store: DispatchStore) => Promise<void>) => {
  const store = await openStore(makeHome())
  try {
    await use(store)
  } finally {
    store.close()
  }
}

test("an idle beat asks no runner for a snapshot", () => withStore(async (store) => {
  const calls: Array<Request> = []
  await beat(store, [], (_runner, request) => {
    calls.push(request)
    return reply(request, unknown)
  })
  expect(calls).toEqual([])
}))

test("a lost reply replays the durable enqueue key and batches both reservations into one snapshot", async () => {
  const home = makeHome()
  const store = await openStore(home)
  const task = taskFor(store.homeId)
  const next = { ...task, taskId: "sample-2" }
  const placements = [placement, { ...placement, taskId: next.taskId }]
  const first: Array<Request> = []
  try {
    commit(store, (tx) => {
      ok(tx.insertTask(task))
      ok(tx.insertTask(next))
    })
    await beat(store, placements, (runner, request) => {
      expect(runner).toBe("west")
      expect(request.commands).toHaveLength(2)
      expect(request.queries).toHaveLength(2)
      expect(ok(store.listUncertainCommands()).map(({ command }) => command)).toEqual([...request.commands])
      expect(ok(store.listReservations(runner))).toHaveLength(2)
      const attemptId = request.commands[0].key.attemptId
      if (attemptId === null) throw new Error("the enqueue carries an attempt id")
      expect(ok(store.getTask(task))?.state).toEqual({ kind: "assigned", attemptId })
      first.push(request)
      return reply(request, unknown)
    })
    expect(first).toHaveLength(1)
  } finally {
    store.close()
  }
  const reopened = await openStore(home)
  try {
    const calls: Array<Request> = []
    await beat(reopened, placements, (runner, request) => {
      expect(runner).toBe("west")
      calls.push(request)
      return {
        ...reply(request, unknown),
        results: request.commands.map(({ key }, index) => ({ key, outcome: { status: "confirmed", value: { queueId: String(42 + index) } } }))
      }
    })
    expect(calls).toEqual(first)
    expect(ok(reopened.listReservations("west")).map(({ state }) => state)).toEqual([
      { kind: "queued", queueId: "42" }, { kind: "queued", queueId: "43" }
    ])
    expect(ok(reopened.listUncertainCommands())).toEqual([])
  } finally {
    reopened.close()
  }
})

test("a no-slot rejected enqueue releases its slot and permits another placement after an unknown reply",
  () => withStore(async (store) => {
    const task = taskFor(store.homeId)
    commit(store, (tx) => { ok(tx.insertTask(task)) })
    const sent: Array<Request> = []
    await beat(store, [placement], (_runner, request) => {
      sent.push(request)
      return reply(request, unknown)
    })
    const [reserved] = ok(store.listReservations("west"))
    expect(reserved.state).toEqual({ kind: "reserved" })
    expect(ok(store.getTask(task))?.state).toEqual({ kind: "assigned", attemptId: reserved.attemptId })
    const outcome = { status: "rejected", reason: "No slot is available for this attempt" } as const
    await beat(store, [placement], (_runner, request) => {
      expect(request).toEqual(sent[0])
      return reply(request, unknown, outcome)
    })
    expect(ok(store.getAttempt(reserved))?.state).toEqual({ kind: "finished", outcome: "failed", reason: outcome.reason })
    expect(ok(store.listReservations("west"))).toEqual([])
    const waiting = ok(store.getTask(task))
    if (waiting === null) throw new Error("Rejected task disappeared")
    expect(waiting.state).toEqual({ kind: "waiting" })
    expect(waiting.hold).toBeNull()
    expect(ok(store.listOpenQuestions())).toEqual([])
    expect(ok(store.getCommand(sent[0].commands[0].key))?.result?.outcome).toEqual(outcome)
    expect(ok(store.listUncertainCommands())).toEqual([])
    let exchanges = 0
    await beat(store, [{ ...placement, taskRevision: waiting.revision }], (_runner, request) => {
      exchanges++
      expect(request.commands).toHaveLength(1)
      expect(request.queries).toHaveLength(1)
      expect(request.commands[0].key.attemptId).not.toBe(reserved.attemptId)
      expect(request.commands[0]).toEqual({
        ...sent[0].commands[0], key: request.commands[0].key
      })
      return reply(request, unknown, { status: "confirmed", value: { queueId: "42" } })
    })
    expect(exchanges).toBe(1)
    const [replacement] = ok(store.listReservations("west"))
    expect(ok(store.listReservations("west"))).toHaveLength(1)
    expect(replacement.state).toEqual({ kind: "queued", queueId: "42" })
    expect(ok(store.getTask(task))?.state).toEqual({ kind: "assigned", attemptId: replacement.attemptId })
    expect(ok(store.getAttempt(reserved))?.state).toEqual({ kind: "finished", outcome: "failed", reason: outcome.reason })
  })
)

for (const replay of [false, true]) {
  test.each([
    ["rejected", "The executor cannot resolve the checkout"],
    ["rejected", "The runner does not serve this home"],
    ["rejected", "The runner cannot prepare the Pueue group"],
    ["rejected", "Invalid executor enqueue key or input"],
    ["unsupported", "The executor cannot resolve the checkout"],
    ["unsupported", "No slot is available for this attempt"]
  ] as const)(
    `%s enqueue with "%s" holds for attention instead of reserving again (unknown replay: ${replay})`,
    (status, reason) => withStore(async (store) => {
      const task = taskFor(store.homeId)
      commit(store, (tx) => { ok(tx.insertTask(task)) })
      const sent: Array<Request> = []
      if (replay) {
        await beat(store, [placement], (_runner, request) => {
          sent.push(request)
          return reply(request, unknown)
        })
      }
      const outcome = { status, reason }
      await beat(store, [placement], (_runner, request) => {
        if (replay) expect(request).toEqual(sent[0])
        sent.push(request)
        return reply(request, unknown, outcome)
      })
      const command = sent[0].commands[0]
      if (command.key.attemptId === null) throw new Error("Enqueue has no attempt")
      expect(ok(store.getAttempt({ ...command.key, attemptId: command.key.attemptId }))?.state).toEqual({
        kind: "finished", outcome: "failed", reason
      })
      expect(ok(store.listReservations("west"))).toEqual([])
      expect(ok(store.getCommand(command.key))?.result?.outcome).toEqual(outcome)
      expect(ok(store.listPendingCommands())).toEqual([])
      expect(ok(store.listUncertainCommands())).toEqual([])
      const held = ok(store.getTask(task))
      if (held === null) throw new Error("Rejected task disappeared")
      expect(held.state).toEqual({ kind: "waiting" })
      const questions = ok(store.listOpenQuestions())
      expect(questions).toHaveLength(1)
      const [question] = questions
      expect(question).toMatchObject({
        homeId: task.homeId, taskId: task.taskId, attemptId: null, text: reason, state: { kind: "open" }
      })
      expect(held.hold).toEqual({
        reason, until: null, at: null, repeat: false,
        questions: [{ questionId: question.questionId, questionRevision: question.questionRevision }]
      })
      let exchanges = 0
      await beat(store, [{ ...placement, taskRevision: held.revision }], (_runner, request) => {
        exchanges++
        return reply(request, unknown)
      })
      expect(exchanges).toBe(0)
      expect(ok(store.listReservations("west"))).toEqual([])
      expect(ok(store.getTask(task))).toEqual(held)
      expect(ok(store.listOpenQuestions())).toEqual(questions)
      const answer = {
        kind: "answer-question", questionId: question.questionId, questionRevision: question.questionRevision, words: "Checkout fixed",
        key: { ...command.key, attemptId: null, action: "resolve-enqueue-hold" }
      } as const
      const answered = answerQuestion(held, held.revision, question, answer, null)
      if (answered.kind !== "accepted") throw new Error("Rejection hold is not answerable")
      expect(answered.delivery).toBeNull()
      expect(answered.task.hold).toBeNull()
      commit(store, (tx) => {
        ok(tx.acceptAnswer(answer, "local"))
        ok(tx.updateTask(held.revision, answered.task))
      })
      await beat(store, [{ ...placement, taskRevision: answered.task.revision }], (_runner, request) => {
        exchanges++
        expect(request.commands).toHaveLength(1)
        expect(request.commands[0].key.attemptId).not.toBe(command.key.attemptId)
        return reply(request, unknown, { status: "confirmed", value: { queueId: "42" } })
      })
      expect(exchanges).toBe(1)
      expect(ok(store.listOpenQuestions())).toEqual([])
      expect(ok(store.listReservations("west")).map(({ state }) => state)).toEqual([{ kind: "queued", queueId: "42" }])
    })
  )
}

const running = (observedAt: number, questions: ReadonlyArray<{ questionId: string; questionRevision: number; text: string; deadline: number | null }> = []): Reading => ({
  status: "fresh", observedAt, value: { state: "running", queueId: "42", runId: null, questions }
})

const finished = (status: "fresh" | "stale", observedAt: number): Reading => ({
  status, observedAt, value: { state: "finished", outcome: "failed", queueId: "42", runId: null }
})

test("a stale, missing or out-of-order snapshot never frees a live reservation", () => withStore(async (store) => {
  commit(store, (tx) => { ok(tx.insertTask(taskFor(store.homeId))) })
  await beat(store, [placement], (_runner, request) => reply(request, running(40), { status: "confirmed", value: { queueId: "42" } }))
  const [active] = ok(store.listReservations("west"))
  expect(active.state.kind).toBe("running")
  for (const reading of [finished("stale", 50), unknown, finished("fresh", 30)]) {
    await beat(store, [], (_runner, request) => reply(request, reading))
    expect(ok(store.getAttempt(active))).toEqual(active)
  }
  await beat(store, [], (_runner, request) => reply(request, finished("fresh", 60)))
  expect(ok(store.getAttempt(active))?.state).toEqual({ kind: "finished", outcome: "failed", reason: "" })
  expect(ok(store.listReservations("west"))).toEqual([])
}))

test("a report task whose executor finishes without saying how the run started closes failed instead of staying assigned forever", () => withStore(async (store) => {
  const task = { ...taskFor(store.homeId), kind: "task" } as const
  commit(store, (tx) => { ok(tx.insertTask(task)) })
  await beat(store, [placement], (_runner, request) => reply(request, running(40), { status: "confirmed", value: { queueId: "42" } }))
  expect(ok(store.getTask(task))?.state.kind).toBe("assigned")
  await beat(store, [], (_runner, request) => reply(request, {
    status: "fresh", observedAt: 60, value: { state: "finished", outcome: "succeeded", queueId: "42", runId: null }
  }))
  expect(ok(store.getTask(task))?.state).toEqual({
    kind: "closed", outcome: "failed", reason: "The executor did not report how the run started"
  })
  expect(ok(store.listReservations("west"))).toEqual([])
}))

test.each(["rejected", "unsupported"] as const)(
  "%s answer stays final without releasing its running attempt",
  (status) => withStore(async (store) => {
    const task = taskFor(store.homeId)
    commit(store, (tx) => { ok(tx.insertTask(task)) })
    const question = { questionId: "ask-1", questionRevision: 1, text: "Proceed?", deadline: null }
    await beat(store, [placement], (_runner, request) =>
      reply(request, running(10, [question]), { status: "confirmed", value: { queueId: "42" } }))
    const [attempt] = ok(store.listReservations("west"))
    const answer = {
      kind: "answer-question", questionId: question.questionId, questionRevision: question.questionRevision, words: "Proceed",
      key: { schema: "orc.command-key.v1", homeId: task.homeId, taskId: task.taskId, attemptId: attempt.attemptId, action: "answer-1" }
    } as const
    commit(store, (tx) => { ok(tx.acceptAnswer(answer, "adapter")) })
    const outcome = { status, reason: "The runner rejected the answer" }
    await beat(store, [], (_runner, request) => {
      expect(request.commands).toEqual([answer])
      return reply(request, unknown, outcome)
    })
    expect(ok(store.getCommand(answer.key))?.result?.outcome).toEqual(outcome)
    expect(ok(store.listReservations("west"))).toEqual([attempt])
    expect(ok(store.getTask(task))?.state).toEqual({ kind: "assigned", attemptId: attempt.attemptId })
    let exchanges = 0
    await beat(store, [], (_runner, request) => {
      exchanges++
      expect(request.commands).toEqual([])
      return reply(request, unknown)
    })
    expect(exchanges).toBe(1)
  })
)

test("an answer confirmation must echo the delivered question revision; a replacement uses its own key", () => withStore(async (store) => {
  const task = taskFor(store.homeId)
  commit(store, (tx) => { ok(tx.insertTask(task)) })
  const first = { questionId: "ask-1", questionRevision: 1, text: "Proceed?", deadline: null }
  const next = { ...first, questionRevision: 2, text: "Proceed with the new plan?" }
  await beat(store, [placement], (_runner, request) => reply(request, running(10, [first]), { status: "confirmed", value: { queueId: "42" } }))
  const [attempt] = ok(store.listReservations("west"))
  const answer = (questionRevision: number) => ({
    kind: "answer-question", questionId: first.questionId, questionRevision, words: "Proceed",
    key: { schema: "orc.command-key.v1", homeId: task.homeId, taskId: task.taskId, attemptId: attempt.attemptId, action: `answer-${questionRevision}` }
  } as const)
  const v1 = answer(1)
  commit(store, (tx) => { ok(tx.acceptAnswer(v1, "adapter")) })
  const confirmed = { status: "confirmed", value: { questionId: next.questionId, questionRevision: 2 } } as const
  await beat(store, [], (_runner, request) => {
    expect(request.commands).toEqual([v1])
    return reply(request, running(20, [next]), confirmed)
  })
  expect(ok(store.getCommand(v1.key))?.result?.outcome.status).toBe("unknown")
  const v2 = answer(2)
  commit(store, (tx) => { ok(tx.acceptAnswer(v2, "adapter")) })
  await beat(store, [], (_runner, request) => {
    expect(request.commands).toEqual([v2])
    return reply(request, running(30, [next]), confirmed)
  })
  expect(ok(store.getCommand(v2.key))?.result?.outcome).toEqual(confirmed)
  expect(ok(store.getCommand(v1.key))?.result?.outcome.status).toBe("unknown")
}))
