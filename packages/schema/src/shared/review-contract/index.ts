import { Schema } from "effect"

const CommitSha = Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u))

export const ReviewRange = Schema.Struct({
  base: CommitSha,
  mergeBase: CommitSha,
  head: CommitSha
})

export const ReviewFinding = Schema.Struct({
  topic: Schema.NonEmptyString,
  id: Schema.NonEmptyString,
  file: Schema.NonEmptyString,
  line: Schema.NullOr(Schema.Int),
  severity: Schema.Literals(["blocker", "major", "minor"]),
  action: Schema.NonEmptyString,
  description: Schema.NonEmptyString
})

export type ReviewFinding = typeof ReviewFinding.Type

export const ReviewFindings = Schema.Array(ReviewFinding)

const result = { version: Schema.Literal("review-result.v1"), ...ReviewRange.fields }

export const PickedReviewer = Schema.Struct({
  slot: Schema.NonEmptyString,
  model: Schema.NonEmptyString,
  position: Schema.Int.check(Schema.isGreaterThan(0)),
  passed: Schema.Array(Schema.Struct({ model: Schema.NonEmptyString, reason: Schema.NonEmptyString }))
})

export type PickedReviewer = typeof PickedReviewer.Type

const problem = { message: Schema.NonEmptyString, slot: Schema.NonEmptyString }
const turnProblem = { ...problem, model: Schema.NonEmptyString }
const AgentUnavailable = Schema.Struct({ ...turnProblem, kind: Schema.Literals(["no-room", "sign-in"]) })
const ReviewTurnFailure = Schema.Struct({ ...turnProblem, kind: Schema.Literals(["agent", "invalid-reply"]) })

export const ReviewBlock = Schema.Union([
  Schema.Struct({ ...problem, kind: Schema.Literal("no-reviewer-room") }),
  AgentUnavailable
])

export type ReviewBlock = typeof ReviewBlock.Type

const ReviewTurnProblem = Schema.Union([AgentUnavailable, ReviewTurnFailure])
export type ReviewTurnProblem = typeof ReviewTurnProblem.Type

const findings = { findings: ReviewFindings, completed: Schema.NonEmptyArray(PickedReviewer) }

export const ReviewResultV1 = Schema.Union([
  Schema.Struct({ ...result, status: Schema.Literal("Completed"), ...findings }),
  Schema.Struct({ ...result, status: Schema.Literal("Incomplete"), ...findings, reason: ReviewTurnProblem }),
  Schema.Struct({ ...result, status: Schema.Literal("Blocked"), reason: ReviewBlock }),
  Schema.Struct({ ...result, status: Schema.Literal("Failed"), reason: ReviewTurnFailure }),
  Schema.Struct({
    version: result.version,
    status: Schema.Literal("Failed"),
    reason: Schema.Struct({ kind: Schema.Literal("input"), message: Schema.NonEmptyString })
  })
])

export type ReviewResultV1 = typeof ReviewResultV1.Type
