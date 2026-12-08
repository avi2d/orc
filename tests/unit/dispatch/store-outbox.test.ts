import { afterEach, expect, test } from "bun:test"
import { rmSync } from "node:fs"
import type { DispatchStore } from "../../../packages/run/src/entities/dispatch-store/index"
import type { AdapterResponseV1 } from "../../../packages/run/src/shared/dispatch-contract/index"
import { closeTask, newHome, openStore, questionFor, seedQuestion, taskFor } from "./store-fixture"

const homes: string[] = []
const makeHome = () => {
  const home = newHome()
  homes.push(home)
  return home
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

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
    expect(() => store.transaction((tx) => {
      tx.acceptAnswer(command, "adapter")
      throw new Error("abort the transition")
    })).toThrow("abort the transition")
    expect(store.getQuestion(question)).toEqual(question)
    expect(store.listPendingCommands()).toEqual([])
    store.transaction((tx) => {
      tx.acceptAnswer(command, "adapter")
      tx.updateTask(1, closeTask(taskFor(store.homeId)))
    })
    store.transaction((tx) => {
      expect(tx.acceptAnswer(command, "adapter").state).toEqual({ kind: "answered", words: "Proceed" })
    })
    expect(store.listPendingCommands()).toEqual([command])
    expect(() => store.transaction((tx) => {
      tx.acceptAnswer({ ...command, words: "Do not proceed" }, "adapter")
    })).toThrow("different action")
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
    store.transaction((tx) => {
      tx.withdrawQuestion(question, "Replaced")
      tx.insertQuestion(replacement)
    })
    expect(() => store.transaction((tx) => {
      tx.acceptAnswer(command, "adapter")
    })).toThrow("no longer open")
    expect(store.listOpenQuestions()).toEqual([replacement])
    expect(store.getCommand(command.key)).toBeNull()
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
  store.transaction((tx) => {
    tx.insertTask({ ...task, kind: "ship", state: { kind: "assigned", attemptId: attempt.attemptId } })
    tx.insertAttempt(attempt)
    tx.enqueueCommand(command)
  })
  expect(store.listPendingCommands()).toEqual([command])
  store.transaction((tx) => {
    expect(tx.beginCommandDelivery(key)).toBe(true)
    expect(tx.beginCommandDelivery(key)).toBe(false)
  })
  store.close()

  const reopened = await openStore(home)
  try {
    expect(reopened.listPendingCommands()).toEqual([])
    expect(reopened.listUncertainCommands().map((entry) => entry.command)).toEqual([command])
    expect(reopened.listReservations("west")).toEqual([attempt])
    expect(() => reopened.transaction((tx) => {
      tx.insertAttempt({ ...attempt, attemptId: "second" })
    })).toThrow("UNIQUE")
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
    store.transaction((tx) => {
      expect(() => tx.recordAdapterResponse(response, 30)).toThrow("no matching command")
    })
    expect(store.getObservation(observation)).toBeNull()
    store.transaction((tx) => {
      tx.acceptAnswer(command, "adapter")
      tx.recordAdapterResponse(response, 30)
    })
    expect(store.getObservation(observation)).toEqual(observation)
    expect(store.getCommand(command.key)?.result).toEqual(response.results[0])
    expect(store.listPendingCommands()).toEqual([])
  } finally {
    store.close()
  }
})
