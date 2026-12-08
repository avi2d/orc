import { expect, test } from "bun:test"
import type { Effect } from "effect"
import type { decodeAttempt, decodeQuestion, decodeTask } from "../../packages/run/src/shared/dispatch-contract/index"
import {
  answerQuestion, closeTask, holdsSlot, reconcileAttempt, reserveTask, type AttemptReading
} from "../../packages/run/src/shared/dispatch-rules/index"

const ref = { homeId: "west", taskId: "orc-42" }
const attemptRef = { ...ref, attemptId: "run-3" }
const task = {
  schema: "orc.task.v1", ...ref, revision: 5, kind: "ship", project: "orc", title: "Check the branch", body: "",
  machine: "machine-1", internal: false, parent: null, split: null, created: 1, hold: null,
  priority: 0, dependsOn: [], state: { kind: "waiting" }
} satisfies Effect.Success<ReturnType<typeof decodeTask>>
const attempt = {
  schema: "orc.attempt.v1", ...attemptRef, revision: 1, runnerId: "runner-1", state: { kind: "reserved" }
} satisfies Effect.Success<ReturnType<typeof decodeAttempt>>
const assignedTask = { ...task, revision: 6, state: { kind: "assigned", attemptId: "run-3" } } as const
const question = {
  schema: "orc.question.v1", ...attemptRef, questionId: "branch", questionRevision: 2, text: "Which branch?",
  state: { kind: "open" }
} satisfies Effect.Success<ReturnType<typeof decodeQuestion>>
const answer = {
  kind: "answer-question",
  key: { schema: "orc.command-key.v1", ...attemptRef, action: "answer-branch-2" },
  questionId: "branch", questionRevision: 2, words: "Use the current branch."
} as const

const placement = {
  machine: "machine-1", runnerId: "runner-1", attemptId: "run-3", prerequisites: "met",
  quota: "available", confirmedFreeSlots: 1
} satisfies Parameters<typeof reserveTask>[2]

test("refuses to reserve a slot from a stale task revision", () => {
  expect(reserveTask(task, 4, placement, [])).toEqual({ kind: "refused", reason: "task-changed" })
})

test("does not treat a hold, missing priority, or unmet prerequisites as an eligible start", () => {
  const heldTask = { ...task, hold: { reason: "Wait for the owner", repeat: false, at: null, until: 1, questions: [] } }
  expect(reserveTask(heldTask, 5, placement, [])).toEqual({ kind: "refused", reason: "held" })
  expect(reserveTask({ ...task, priority: null }, 5, placement, [])).toEqual({ kind: "refused", reason: "no-priority" })
  expect(reserveTask(task, 5, { ...placement, prerequisites: "unmet" }, [])).toEqual({ kind: "refused", reason: "prerequisites-unmet" })
})

test("does not dispatch a decision or start a task on a machine other than its pin", () => {
  expect(reserveTask({ ...task, kind: "decision" }, 5, placement, [])).toEqual({ kind: "refused", reason: "decision-task" })
  expect(reserveTask(task, 5, { ...placement, machine: "machine-2" }, [])).toEqual({ kind: "refused", reason: "wrong-machine" })
})

test("does not treat missing admission facts or a full runner as permission to reserve", () => {
  expect(reserveTask(task, 5, { ...placement, quota: "unconfirmed" }, [])).toEqual({ kind: "refused", reason: "quota-unavailable" })
  expect(reserveTask(task, 5, { ...placement, confirmedFreeSlots: null }, [])).toEqual({ kind: "refused", reason: "no-slot" })
  expect(reserveTask(task, 5, { ...placement, confirmedFreeSlots: 0 }, [])).toEqual({ kind: "refused", reason: "no-slot" })
})

test("does not conflate questions for tasks with the same ID in different homes", () => {
  const open = { ...question, attemptId: null }
  expect(reserveTask(task, 5, placement, [open])).toEqual({ kind: "refused", reason: "open-question" })
  expect(reserveTask(task, 5, placement, [{ ...open, homeId: "east" }])).toEqual({
    kind: "reserved",
    task: assignedTask,
    attempt,
    startKey: { schema: "orc.command-key.v1", ...attemptRef, action: "start-attempt" }
  })
})

const finished = { kind: "finished", outcome: "succeeded", reason: "" } as const

test("does not free or replace a reservation whose start result is unknown", () => {
  const reserved = reserveTask(task, 5, placement, [])
  if (reserved.kind !== "reserved") throw new Error("Expected the eligible task to reserve a slot")
  const observed = reconcileAttempt(reserved.attempt, 1, null, { status: "unknown", reason: "Reply lost" })

  expect(observed).toEqual({ kind: "unchanged", reason: "unknown" })
  expect(holdsSlot(reserved.attempt)).toBe(true)
  expect(reserveTask(reserved.task, 6, { ...placement, attemptId: "run-4" }, [])).toEqual({
    kind: "refused", reason: "task-not-waiting"
  })
  expect(closeTask(reserved.task, 6, { outcome: "start-failed", reason: "Reply lost" }, [], reserved.attempt)).toEqual({
    kind: "refused", reason: "attempt-not-finished"
  })
})

test("does not turn queue confirmation into a running attempt", () => {
  const queued = { kind: "queued", queueId: "job-314" } as const
  const result = reconcileAttempt(attempt, 1, null, {
    status: "fresh", observedAt: 11, value: { ...attemptRef, state: queued }
  })
  expect(result).toEqual({ kind: "updated", attempt: { ...attempt, revision: 2, state: queued } })
  expect(holdsSlot({ state: queued })).toBe(true)
})

test("does not end an attempt from an old observation or a different attempt", () => {
  const older = {
    status: "fresh", observedAt: 10, value: { ...attemptRef, state: finished }
  } satisfies AttemptReading
  expect(reconcileAttempt(attempt, 1, null, { ...older, status: "stale" })).toEqual({
    kind: "unchanged", reason: "stale"
  })
  expect(reconcileAttempt(attempt, 1, 11, older)).toEqual({ kind: "unchanged", reason: "out-of-order" })
  expect(reconcileAttempt(attempt, 1, null, { ...older, value: { ...older.value, attemptId: "run-2" } })).toEqual({
    kind: "refused", reason: "wrong-attempt"
  })
  expect(reconcileAttempt(attempt, 2, null, older)).toEqual({ kind: "refused", reason: "attempt-changed" })
})

test("does not keep a slot after confirmed completion or reopen the finished attempt", () => {
  const result = reconcileAttempt(attempt, 1, 11, {
    status: "fresh", observedAt: 12, value: { ...attemptRef, state: finished }
  })
  if (result.kind !== "updated") throw new Error("Expected new terminal evidence to update the attempt")
  expect(result.attempt).toEqual({ ...attempt, revision: 2, state: finished })
  expect(holdsSlot(result.attempt)).toBe(false)
  expect(reconcileAttempt(result.attempt, 2, 12, {
    status: "fresh", observedAt: 13, value: { ...attemptRef, state: { kind: "running" } }
  })).toEqual({ kind: "refused", reason: "invalid-transition" })
})

test("does not accept an answer to a superseded question, stale task, or different attempt", () => {
  expect(answerQuestion(assignedTask, 6, { ...question, questionRevision: 3 }, answer, null)).toEqual({
    kind: "refused", reason: "question-changed"
  })
  expect(answerQuestion(assignedTask, 5, question, answer, null)).toEqual({ kind: "refused", reason: "task-changed" })
  expect(answerQuestion(assignedTask, 6, question, { ...answer, key: { ...answer.key, attemptId: "run-2" } }, null)).toEqual({
    kind: "refused", reason: "wrong-attempt"
  })
})

test("does not leave open questions on a closed task or let an old Inbox action answer one", () => {
  const done = { outcome: "done", reason: "Finished" } as const
  const otherHome = { ...question, homeId: "east" }
  const priorAnswer = { ...question, questionId: "checkout", state: { kind: "answered", words: "Keep it." } } as const
  const result = closeTask(assignedTask, 6, done, [question, otherHome, priorAnswer], { ...attempt, state: finished })
  if (result.kind !== "closed") throw new Error("Expected confirmed completion to allow closure")

  expect(result.task).toEqual({ ...assignedTask, revision: 7, state: { kind: "closed", ...done } })
  expect(result.withdrawnQuestions).toEqual([{ ...question, state: { kind: "withdrawn", reason: "Task closed" } }])
  expect(answerQuestion(result.task, 7, question, answer, null)).toEqual({ kind: "refused", reason: "task-closed" })
})

test("does not write or enqueue a second answer when the same command is replayed", () => {
  const result = answerQuestion(assignedTask, 6, question, answer, null)
  if (result.kind !== "accepted") throw new Error("Expected the current question to accept an answer")
  const receipt = { action: "answer-branch-2", question: { ...question, state: { kind: "answered", words: answer.words } as const } }

  expect(result).toEqual({ kind: "accepted", task: assignedTask, receipt, delivery: answer })
  expect(answerQuestion(assignedTask, 6, { ...question, questionRevision: 3 }, answer, result.receipt)).toEqual({
    kind: "replayed", receipt
  })
  expect(answerQuestion(assignedTask, 6, question, { ...answer, words: "Use main." }, result.receipt)).toEqual({
    kind: "refused", reason: "command-conflict"
  })
})

test.each([
  { name: "pre-assignment", task, attemptId: null },
  { name: "assigned", task: assignedTask, attemptId: "run-3" },
  { name: "parked", task, attemptId: "run-3" }
])("does not retain the final answered hold reference for a $name task", ({ task: currentTask, attemptId }) => {
  const heldTask = {
    ...currentTask,
    hold: { reason: "Choose a branch", repeat: false, at: 1, until: null, questions: [{ questionId: "branch", questionRevision: 2 }] }
  }
  const currentQuestion = { ...question, attemptId }
  const command = { ...answer, key: { ...answer.key, attemptId } }
  const result = answerQuestion(heldTask, currentTask.revision, currentQuestion, command, null)
  if (result.kind !== "accepted") throw new Error("Expected the held question to accept an answer")

  expect(result.task).toEqual({ ...currentTask, revision: currentTask.revision + 1, hold: null })
  expect(result.delivery).toEqual(currentTask.state.kind === "assigned" ? command : null)
  if (currentTask.state.kind === "waiting") {
    expect(reserveTask(result.task, result.task.revision, placement, [result.receipt.question]).kind).toBe("reserved")
  }
})

test("does not release a two-question hold early or keep it after both answers", () => {
  const heldTask = {
    ...task,
    hold: {
      reason: "Choose a branch and reviewer", repeat: true, at: 1, until: 10,
      questions: [{ questionId: "branch", questionRevision: 2 }, { questionId: "reviewer", questionRevision: 1 }]
    }
  }
  const command = { ...answer, key: { ...answer.key, attemptId: null } }
  const first = answerQuestion(heldTask, 5, { ...question, attemptId: null }, command, null)
  if (first.kind !== "accepted") throw new Error("Expected the first held question to accept an answer")

  expect(first.task).toEqual({
    ...heldTask, revision: 6, hold: { ...heldTask.hold, questions: [{ questionId: "reviewer", questionRevision: 1 }] }
  })
  expect(reserveTask(first.task, 6, placement, [])).toEqual({ kind: "refused", reason: "held" })
  expect(answerQuestion(first.task, 5, first.receipt.question, command, first.receipt)).toEqual({
    kind: "replayed", receipt: first.receipt
  })

  const nextQuestion = { ...question, attemptId: null, questionId: "reviewer", questionRevision: 1 }
  const nextCommand = {
    ...command, questionId: "reviewer", questionRevision: 1,
    key: { ...command.key, action: "answer-reviewer-1" }
  }
  const last = answerQuestion(first.task, 6, nextQuestion, nextCommand, null)
  if (last.kind !== "accepted") throw new Error("Expected the final held question to accept an answer")

  expect(last.task).toEqual({ ...task, revision: 7, hold: null })
  expect(reserveTask(last.task, 7, placement, [first.receipt.question, last.receipt.question]).kind).toBe("reserved")
})

test.each([
  { questions: [] },
  { questions: [{ questionId: "branch", questionRevision: 3 }] },
  { questions: [{ questionId: "reviewer", questionRevision: 2 }] }
])("does not remove a hold for an answer outside its exact question references: %j", ({ questions }) => {
  const heldTask = { ...task, hold: { reason: "Wait", repeat: false, at: 1, until: null, questions } }
  const result = answerQuestion(heldTask, 5, question, answer, null)
  if (result.kind !== "accepted") throw new Error("Expected the unrelated open question to accept an answer")

  expect(result.task).toEqual(heldTask)
})

test("does not send a parked task's answer to the attempt it already left", () => {
  expect(answerQuestion(task, 5, question, answer, null)).toEqual({
    kind: "accepted",
    task,
    receipt: { action: "answer-branch-2", question: { ...question, state: { kind: "answered", words: answer.words } } },
    delivery: null
  })
})
