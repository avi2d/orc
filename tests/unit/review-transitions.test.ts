import { expect, test } from "bun:test"
import { answerQuestion } from "../../packages/run/src/shared/dispatch-rules/index"
import { applyReviewResult, normalizeReviewFinding, startReview } from "../../packages/run/src/shared/review-transitions/index"

const ref = { homeId: "west", taskId: "orc-42", attemptId: "run-1" }
const head = "a".repeat(40)
const key = { schema: "orc.command-key.v1", ...ref, action: "review.run:r1" } as const
const task = {
  schema: "orc.task.v1", homeId: ref.homeId, taskId: ref.taskId, revision: 3, kind: "ship",
  project: "orc", title: "Fix the receipt", body: "", machine: null, internal: false,
  parent: null, split: null, created: 1, hold: null, priority: 1, dependsOn: [],
  state: { kind: "assigned", attemptId: ref.attemptId }
} as const
const site = { task, head, attempt: { ...ref, state: { kind: "running" } } } as const
const request = { key, head, phase: "ready" } as const
const pending = { ...request, phase: "pending" } as const
const room = { kind: "available" } as const
const direct = { mode: "direct-PR" } as const
const orc = { mode: "orc", sentPerRound: [], askUserFindings: [], maxFixRounds: 2 } as const
const finding = (topic: string, severity: "blocker" | "major" | "minor", action: string) =>
  ({ id: topic, file: "receipt.ts", topic, severity, action })
const findings = [
  finding("wrong-total", "blocker", "Multiply the price and quantity"),
  finding("missing-unit", "major", "Print cents"),
  finding("spacing", "minor", "Use one space"),
  finding("rounding", "blocker", "ask-user")
] as const
const [blocker, major, minor, questionFinding] = findings
const completed = { status: "Completed", head, findings } as const

test("does not send a review without quota or send a pending review twice", () => {
  expect(startReview(site, request, { kind: "unavailable", reason: "Slot two is full" }))
    .toEqual({ kind: "waiting", reason: "quota", detail: "Slot two is full" })
  expect(startReview(site, request, room)).toEqual({ kind: "ready", request: pending })
  expect(startReview(site, pending, room)).toEqual({ kind: "waiting", reason: "result" })
})

test.each([
  { name: "the reviewed head differs", current: site, reply: { ...completed, head: "b".repeat(40) }, resultKey: key, reason: "wrong-head" },
  { name: "the branch moved", current: { ...site, head: "b".repeat(40) }, reply: completed, resultKey: key, reason: "wrong-head" },
  { name: "the head cannot be read", current: { ...site, head: null }, reply: completed, resultKey: key, reason: "wrong-head" },
  {
    name: "the attempt was replaced",
    current: { ...site, task: { ...task, state: { ...task.state, attemptId: "run-2" } } },
    reply: completed, resultKey: key, reason: "wrong-attempt"
  },
  {
    name: "an earlier request reviewed the same head",
    current: site, reply: completed, resultKey: { ...key, action: "review.run:older" }, reason: "wrong-request"
  }
])("does not apply the result when $name", ({ current, reply, resultKey, reason }) => {
  expect(applyReviewResult(current, pending, { key: resultKey, result: reply }, orc)).toEqual({ kind: "refused", reason })
})

test("does not continue twice after the same result is delivered again", () => {
  const receipt = { key, result: completed }
  const applied = applyReviewResult(site, pending, receipt, direct)
  if (applied.kind !== "applied") throw new Error("Expected the current result to apply")
  expect(applied.next).toEqual({ kind: "publish", findings })
  expect(applyReviewResult(site, applied.request, receipt, direct)).toEqual({ kind: "unchanged", reason: "duplicate" })
  expect(applyReviewResult(site, request, receipt, direct)).toEqual({ kind: "refused", reason: "not-started" })
})

test("does not start a review when an answer to the previous question revision arrives late", () => {
  const question = {
    ...ref, schema: "orc.question.v1", questionId: "checkout", questionRevision: 2, text: "Use this checkout?",
    state: { kind: "open" }
  } as const
  const command = {
    kind: "answer-question", key: { ...key, action: "answer-checkout-1" },
    questionId: question.questionId, questionRevision: 1, words: "Yes"
  } as const
  const state = { kind: "waiting-for-answer", questionId: question.questionId, questionRevision: question.questionRevision } as const
  const waiting = { ...site, attempt: { ...site.attempt, state } }

  expect(answerQuestion(task, task.revision, question, command, null)).toEqual({ kind: "refused", reason: "question-changed" })
  expect(startReview(waiting, request, room)).toEqual({
    kind: "waiting", reason: "answer", question: { questionId: "checkout", questionRevision: 2 }
  })
})

test("does not treat an incomplete review as clean or discard its valid findings", () => {
  const result = {
    status: "Incomplete", head, findings, reason: { kind: "invalid-reply", message: "The second slot did not return findings" }
  } as const
  expect(applyReviewResult(site, pending, { key, result }, direct)).toEqual({
    kind: "applied", request: { ...pending, phase: "applied" }, result, next: { kind: "publish", findings }
  })
  expect(applyReviewResult(site, pending, { key, result }, orc)).toMatchObject({
    kind: "applied", result, next: { kind: "fix", findings: [blocker, major, minor], askUserFindings: [questionFinding] }
  })
})

test.each([orc, direct])("does not publish or fix when reviewer selection ran out of quota in $mode mode", (policy) => {
  const result = { status: "Blocked", head, reason: { kind: "no-reviewer-room", message: "Slot two is full" } } as const
  expect(applyReviewResult(site, pending, { key, result }, policy)).toMatchObject({
    kind: "applied", next: { kind: "wait-for-quota", detail: "Slot two is full" }
  })
})

test("does not turn a failed first review into a successful orc review or block direct-PR delivery", () => {
  const result = { status: "Failed", head, reason: { kind: "agent", message: "Reviewer exited" } } as const
  expect(applyReviewResult(site, pending, { key, result }, orc)).toMatchObject({ kind: "applied", next: { kind: "stop" } })
  expect(applyReviewResult(site, pending, { key, result }, direct)).toMatchObject({
    kind: "applied", result, next: { kind: "publish", findings: [] }
  })
})

test("does not drop first-round warnings or information when a fix round runs", () => {
  expect(applyReviewResult(site, pending, { key, result: completed }, orc)).toMatchObject({
    kind: "applied", next: { kind: "fix", findings: [blocker, major, minor], askUserFindings: [questionFinding] }
  })
})

test("does not send later warnings or information to the fixer or lose an earlier question", () => {
  const result = { ...completed, findings: [blocker, major, minor] }
  const policy = { ...orc, sentPerRound: [[major]], askUserFindings: [questionFinding] }
  expect(applyReviewResult(site, pending, { key, result }, policy)).toMatchObject({
    kind: "applied", next: { kind: "fix", findings: [blocker], askUserFindings: [questionFinding] }
  })
  expect(applyReviewResult(site, pending, { key, result: { ...result, findings: [major, minor] } }, policy)).toMatchObject({
    kind: "applied", next: { kind: "publish", findings: [major, minor, questionFinding], stop: "severity-bar" }
  })
})

test.each([
  { name: "only information and person questions remain", reported: [minor, questionFinding], sentPerRound: [], stop: "cleared" },
  { name: "the fixer saw the same file and topic under another ID", reported: findings, sentPerRound: [[{ ...blocker, id: "earlier-id" }]], stop: "repeat" },
  { name: "the fix cap is exhausted", reported: findings, sentPerRound: [[major], [blocker]], stop: "round-limit" }
])("does not schedule a fix when $name", ({ reported, sentPerRound, stop }) => {
  expect(applyReviewResult(site, pending, { key, result: { ...completed, findings: reported } }, { ...orc, sentPerRound }))
    .toMatchObject({ kind: "applied", next: { kind: "publish", findings: reported, stop } })
})

test.each([
  { from: "error", to: "blocker" },
  { from: "warning", to: "major" },
  { from: "info", to: "minor" },
  { from: "blocker", to: "blocker" },
  { from: "major", to: "major" },
  { from: "minor", to: "minor" }
] as const)("does not misclassify $from or alter the ask-user action", ({ from, to }) => {
  expect(normalizeReviewFinding({ ...questionFinding, severity: from })).toEqual({ ...questionFinding, severity: to })
})
