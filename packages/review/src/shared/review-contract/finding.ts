import { Schema } from "effect"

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
