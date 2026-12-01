import { expect, test } from "bun:test"
import { guardJson } from "../../../packages/herdr-app/src/guard"
import { show } from "../../../packages/herdr-app/src/guard-show"
import { finishedReviewFixes, readRunReview, reviewTurns } from "../../../packages/herdr-app/src/run-review"

const issue = { id: "F1", file: "send.ts", line: 42, topic: "duplicate-send", severity: "error", action: "Check the reminder ID", description: "A retry can send twice." }
const decision = { ...issue, id: "F2", topic: "old-reminders", action: "ask-user", description: "What should happen to old reminders?" }
const finding = { ...issue, id: "F3", line: 12, topic: "missing-log", severity: "warning", description: "No reminder ID in the log." }

const step = (name: string, attempt: number, status: string, evidence: ReadonlyArray<object> = []) => ({
  id: attempt, name, attempt, status, evidence, from: null, model: "test/reviewer", thinking: null, piSessionFile: null
})

const round1 = step("review", 1, "passed", [{ direction: "out", kind: "review", path: "review.json" }])
const fix1 = step("fix", 1, "passed", [{ direction: "in", kind: "checks", path: "review-fix-1.json" }])
const round2 = step("review", 2, "passed", [{ direction: "out", kind: "review", path: "review-2.json" }])
const round3 = step("review", 3, "passed", [{ direction: "out", kind: "review", path: "review-3.json" }])

const review = async (steps: ReadonlyArray<object>, files: Record<string, unknown>, ended = false, mode = "orc") => {
  const result = guardJson(JSON.stringify({
    schema: "orc.show.v1", run: { taskFile: "task.md", ended: ended ? "2026-11-30T10:00:00Z" : null }, steps
  }), show)
  if (result.kind === "refused") throw Error(result.reason)
  return readRunReview(result.value, mode, (path) => Promise.resolve(Object.hasOwn(files, path) ? JSON.stringify(files[path]) : null))
}

test("a later review dropping an ask-user finding does not count it as fixed or lose the decision", async () => {
  const result = await review([round1, fix1, round2], {
    "review.json": [issue, decision], "review-fix-1.json": [issue], "review-2.json": [finding]
  }, true)
  expect(result.phase).toBe("complete")
  expect(result.notReportedAgain?.map((item) => item.topic)).toEqual(["duplicate-send"])
  expect(result.decisions.map((item) => item.description)).toEqual(["What should happen to old reminders?"])
  expect(result.lastFindings?.map((item) => item.description)).toEqual(["No reminder ID in the log."])
})

test("a finding that returns at a different line is not still counted as gone", async () => {
  const result = await review([round1, fix1, round2, round3], {
    "review.json": [issue], "review-fix-1.json": [issue], "review-2.json": [], "review-3.json": [{ ...issue, id: "F4", line: 92 }]
  }, true)
  expect(result.notReportedAgain).toEqual([])
})

test("a running second round does not claim the passed fixer cleared its inputs", async () => {
  const result = await review([round1, fix1, step("review", 2, "running")], {
    "review.json": [issue], "review-fix-1.json": [issue]
  })
  expect(result.phase).toBe("reviewing")
  expect(reviewTurns(result.steps).at(-1)?.step.model).toBe("test/reviewer")
  expect(finishedReviewFixes(result.steps)).toHaveLength(1)
  expect(result.notReportedAgain).toBeNull()
})

test("a missing final review file is not an empty review", async () => {
  const result = await review([round1, fix1, round2], { "review.json": [issue], "review-fix-1.json": [issue] }, true)
  expect(result.incomplete).toBe(true)
  expect(result.lastFindings).toBeNull()
  expect(result.notReportedAgain).toBeNull()
})

test("a direct-PR run waiting for a reviewer shows the wait instead of a failed review", async () => {
  const waiting = { ...step("review", 1, "failed"), model: null }
  const result = await review([waiting], { "reviewer-wait.json": { reason: "review 1 (other family) has no model left" } }, true, "direct-PR")
  expect(result.phase).toBe("quota")
})

test("direct-PR does not wait for a fix round or require a native topic", async () => {
  const { topic: _topic, ...direct } = issue
  const result = await review([round1], { "review.json": [{ ...direct, severity: "major" }] }, false, "direct-PR")
  expect(result.phase).toBe("complete")
  expect(result.lastFindings?.map((item) => item.severity)).toEqual(["major"])
  expect(finishedReviewFixes(result.steps)).toHaveLength(0)
})
