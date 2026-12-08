import { expect, test } from "bun:test"
import * as BunServices from "@effect/platform-bun/BunServices"
import { Effect } from "effect"
import type { DispatchStore } from "../../../packages/run/src/entities/dispatch-store/index"
import type { AdapterRequestV1, AdapterResponseV1 } from "../../../packages/run/src/shared/dispatch-contract/index"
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
  prerequisites: "met", quota: "available", checkout: "/src/sample", provider: "openai"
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
      expect(ok(store.listUncertainCommands()).map(({ command }) => command)).toEqual(request.commands)
      expect(ok(store.listReservations(runner))).toHaveLength(2)
      expect(ok(store.getTask(task))?.state).toEqual({ kind: "assigned", attemptId: request.commands[0].key.attemptId })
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

test.each(["rejected", "unsupported"] as const)(
  "%s enqueue must release its slot instead of stranding the task after an unknown reply",
  (status) => withStore(async (store) => {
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
    const outcome = { status, reason: "No slot is available for this attempt" }
    await beat(store, [placement], (_runner, request) => {
      expect(request).toEqual(sent[0])
      return reply(request, unknown, outcome)
    })
    expect(ok(store.getAttempt(reserved))?.state).toEqual({ kind: "finished", outcome: "failed", reason: outcome.reason })
    expect(ok(store.listReservations("west"))).toEqual([])
    const waiting = ok(store.getTask(task))
    if (waiting === null) throw new Error("Rejected task disappeared")
    expect(waiting.state).toEqual({ kind: "waiting" })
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
  expect(active?.state.kind).toBe("running")
  for (const reading of [finished("stale", 50), unknown, finished("fresh", 30)]) {
    await beat(store, [], (_runner, request) => reply(request, reading))
    expect(ok(store.getAttempt(active))).toEqual(active)
  }
  await beat(store, [], (_runner, request) => reply(request, finished("fresh", 60)))
  expect(ok(store.getAttempt(active))?.state).toEqual({ kind: "finished", outcome: "failed", reason: "" })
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
