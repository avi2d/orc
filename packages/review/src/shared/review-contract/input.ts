import { Schema } from "effect"

const CommitSha = Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u))

export const ReviewRange = Schema.Struct({
  base: CommitSha,
  mergeBase: CommitSha,
  head: CommitSha
})

const ReviewerSlot = Schema.Struct({
  slot: Schema.NonEmptyString,
  models: Schema.NonEmptyArray(Schema.NonEmptyString)
})

const ReviewerPanel = Schema.NonEmptyArray(ReviewerSlot).check(
  Schema.makeFilter((panel) => new Set(panel.map(({ slot }) => slot)).size === panel.length || "Use a different name for each reviewer slot.")
)

export const ReviewInputV1 = Schema.Struct({
  ...ReviewRange.fields,
  repo: Schema.NonEmptyString,
  diff: Schema.String,
  intent: Schema.NullOr(Schema.String),
  writerModel: Schema.NullOr(Schema.NonEmptyString),
  reviewers: Schema.Struct({
    default: ReviewerPanel,
    byWriter: Schema.optional(Schema.Record(Schema.String, ReviewerPanel))
  }),
  rules: Schema.Array(Schema.NonEmptyString)
})

export type ReviewInputV1 = typeof ReviewInputV1.Type
