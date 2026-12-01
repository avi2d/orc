import { Result, Schema } from "effect"
import type { AgentSignIn } from "../../shared/lib/index"

const ReviewFinding = Schema.Struct({
  topic: Schema.NonEmptyString,
  id: Schema.String,
  file: Schema.String,
  line: Schema.NullOr(Schema.Int),
  severity: Schema.Literals(["blocker", "major", "minor"]),
  action: Schema.String,
  description: Schema.String
})

const OrcReviewFinding = Schema.Struct({
  ...ReviewFinding.fields,
  severity: Schema.Literals(["error", "warning", "info"])
})

const OrcReviewFindings = Schema.Array(OrcReviewFinding)
const decodeOrcFindings = Schema.decodeUnknownResult(Schema.fromJsonString(OrcReviewFindings))

export class OrcReviewOutputError extends Schema.TaggedError<OrcReviewOutputError>()("OrcReviewOutputError", {
  message: Schema.String
}) {}

export const decodeOrcReviewFindings = (input: string): Result.Result<typeof OrcReviewFindings.Type, OrcReviewOutputError> =>
  decodeOrcFindings(input).pipe(Result.mapError((error) => new OrcReviewOutputError({ message: error.message })))

export const ReviewFindings = Schema.Array(ReviewFinding)

export type ReviewFinding = typeof ReviewFinding.Type | typeof OrcReviewFinding.Type

export const RecordedReview = Schema.Struct({ status: Schema.Literal("passed"), findings: Schema.Array(Schema.Union([ReviewFinding, OrcReviewFinding])), file: Schema.String })

interface ReviewFailure {
  readonly reason: string
  readonly signInNeeded?: AgentSignIn
}

export interface FailedReview extends ReviewFailure {
  readonly review: number
}

type PassedReview = typeof RecordedReview.Type & { readonly failedReview?: FailedReview }

export type ReviewOutcome = (PassedReview | ({ readonly status: "failed" } & ReviewFailure)) & { readonly sessionFile?: string }

export const reviewFailureOf = (review: ReviewOutcome): ReviewFailure | undefined =>
  review.status === "failed" ? review : review.failedReview

export type ReviewAtHeadOutcome = ReviewOutcome & { readonly reusedFrom: string | null }
