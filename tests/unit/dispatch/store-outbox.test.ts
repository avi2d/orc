import { expect, test } from "bun:test"
import { Result } from "effect"
import { DispatchStoreError, type DispatchStore } from "../../../packages/run/src/entities/dispatch-store/index"
import type { AdapterResponseV1 } from "../../../packages/run/src/shared/dispatch-contract/index"
import { closeTask, commit, failureOf, homeFactory, ok, openStore, questionFor, seedQuestion, taskFor } from "./store-fixture"

const makeHome = homeFactory()

const answerFor = (store: DispatchStore) => {
  const question = questionFor(taskFor(store.homeId))
  return {
    kind: "answer-question",
    key: {
      schema: "orc.command-key.v1", homeId: question.homeId, taskId: question.taskId,
      attemptId: question.attemptId, action: "answer-hold-v1"
    },
    questionId: question.questionId, questionRevision: question.questionRevision, words: "Proceed"
  } as const
}

test("answer delivery does not survive a rolled-back answer or enqueue a second reply on replay", async () => {
  const store = await openStore(makeHome())
  try {
    seedQuestion(store)
    const command = answerFor(store)
    const question = questionFor(taskFor(store.homeId))
    const aborted = store.transaction((tx) =>
      Result.flatMap(tx.acceptAnswer(command, "adapter"), () => Result.fail(new DispatchStoreError({ message: "abort the transition" }))))
    expect(Result.isFailure(aborted)).toBe(true)
    expect(ok(store.getQuestion(question))).toEqual(question)
    expect(ok(store.listPendingCommands())).toEqual([])
    commit(store, (tx) => {
      ok(tx.acceptAnswer(command, "adapter"))
      ok(tx.updateTask(1, closeTask(taskFor(store.homeId))))
    })
    commit(store, (tx) => {
      expect(ok(tx.acceptAnswer(command, "adapter")).state).toEqual({ kind: "answered", words: "Proceed" })
    })
    expect(ok(store.listPendingCommands())).toEqual([command])
    expect(failureOf(store.transaction((tx) => tx.acceptAnswer({ ...command, words: "Do not proceed" }, "adapter"))))
      .toContain("different action")
  } finally {
    store.close()
  }
})

test("a stale answer cannot settle a replacement question or enqueue a command", async () => {
  const store = await openStore(makeHome())
  try {
    seedQuestion(store)
    const question = questionFor(taskFor(store.homeId))
    const replacement = { ...question, questionRevision: 2 }
    const command = answerFor(store)
    commit(store, (tx) => {
      ok(tx.withdrawQuestion(question, "Replaced"))
      ok(tx.insertQuestion(replacement))
    })
    expect(failureOf(store.transaction((tx) => tx.acceptAnswer(command, "adapter")))).toContain("no longer open")
    expect(ok(store.listOpenQuestions())).toEqual([replacement])
    expect(ok(store.getCommand(command.key))).toBeNull()
  } finally {
    store.close()
  }
})

test("an unconfirmed dispatch does not reappear as unsent or discard its reservation", async () => {
  const home = makeHome()
  const store = await openStore(home)
  const task = taskFor(store.homeId)
  const attempt = {
    schema: "orc.attempt.v1", homeId: task.homeId, taskId: task.taskId, attemptId: "attempt-1",
    runnerId: "west", revision: 1, state: { kind: "reserved" }
  } as const
  const key = {
    schema: "orc.command-key.v1", homeId: task.homeId, taskId: task.taskId, attemptId: attempt.attemptId, action: "queue"
  } as const
  const command = { kind: "execute", key, operation: "queue", input: {} } as const
  commit(store, (tx) => {
    ok(tx.insertTask({ ...task, kind: "ship", state: { kind: "assigned", attemptId: attempt.attemptId } }))
    ok(tx.insertAttempt(attempt))
    ok(tx.enqueueCommand(command))
  })
  expect(ok(store.listPendingCommands())).toEqual([command])
  commit(store, (tx) => {
    expect(ok(tx.beginCommandDelivery(key))).toBe(true)
    expect(ok(tx.beginCommandDelivery(key))).toBe(false)
  })
  store.close()

  const reopened = await openStore(home)
  try {
    expect(ok(reopened.listPendingCommands())).toEqual([])
    expect(ok(reopened.listUncertainCommands()).map((entry) => entry.command)).toEqual([command])
    expect(ok(reopened.listReservations("west"))).toEqual([attempt])
    expect(failureOf(reopened.transaction((tx) => tx.insertAttempt({ ...attempt, attemptId: "second" })))).toContain("UNIQUE")
  } finally {
    reopened.close()
  }
})

test("an adapter response with an unmatched result does not save only its observations", async () => {
  const store = await openStore(makeHome())
  try {
    seedQuestion(store)
    const command = answerFor(store)
    const observation = {
      schema: "orc.observation.v1", kind: "queue", objectId: "job/314",
      reading: { status: "fresh", observedAt: 25, value: "queued" }
    } as const
    const response = {
      schema: "orc.adapter.response.v1", observations: [observation],
      results: [{ key: command.key, outcome: { status: "confirmed", value: null } }]
    } satisfies typeof AdapterResponseV1.Type
    commit(store, (tx) => {
      expect(failureOf(tx.recordAdapterResponse(response, 30))).toContain("no matching command")
    })
    expect(ok(store.getObservation(observation))).toBeNull()
    commit(store, (tx) => {
      ok(tx.acceptAnswer(command, "adapter"))
      ok(tx.recordAdapterResponse(response, 30))
    })
    expect(ok(store.getObservation(observation))).toEqual(observation)
    expect(ok(store.getCommand(command.key))?.result).toEqual(response.results[0])
    expect(ok(store.listPendingCommands())).toEqual([])
  } finally {
    store.close()
  }
})
