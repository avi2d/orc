import { expect, test } from "bun:test"
import { Schema } from "effect"
import { ReviewInputV1, ReviewResultV1 } from "../../../packages/review/src/shared/review-contract/index"

const range = { base: "a".repeat(40), mergeBase: "b".repeat(40), head: "c".repeat(40) }
const input = {
  ...range,
  repo: "/repo",
  diff: "",
  intent: null,
  writerModel: null,
  reviewers: { default: [{ slot: "one", models: ["reviewer/one"] }] },
  rules: []
}
const isInput = Schema.is(ReviewInputV1)
const isResult = Schema.is(ReviewResultV1)

test("does not accept a mutable ref or an absent merge base in a fixed review input", () => {
  expect(isInput(input)).toBe(true)
  expect(isInput({ ...input, head: "HEAD" })).toBe(false)
  expect(isInput({ ...input, mergeBase: undefined })).toBe(false)
})

test("does not allow empty or duplicate required reviewer slots", () => {
  expect(isInput({ ...input, reviewers: { default: [] } })).toBe(false)
  expect(isInput({ ...input, reviewers: { default: [...input.reviewers.default, ...input.reviewers.default] } })).toBe(false)
})

test("does not require an invented revision when input preparation fails", () => {
  expect(isResult({
    version: "review-result.v1",
    status: "Failed",
    reason: { kind: "input", message: "The base ref could not be resolved." }
  })).toBe(true)
})

test("does not accept an unversioned or uncovered result as a completed review", () => {
  const result = {
    ...range,
    status: "Completed",
    version: "review-result.v1",
    findings: [],
    completed: [{ slot: "one", model: "reviewer/one", position: 1, passed: [] }]
  }
  expect(isResult(result)).toBe(true)
  expect(isResult({ ...result, completed: [] })).toBe(false)
  expect(isResult({ ...result, version: undefined })).toBe(false)
})
