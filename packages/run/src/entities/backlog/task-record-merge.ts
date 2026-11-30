import { Schema, SchemaTransformation } from "effect"

export const MergeRecord = Schema.Struct({
  basis: Schema.Literals(["owner-word", "captain-word", "yolo-green", "observed"]).pipe(
    Schema.decodeTo(
      Schema.Literals(["owner-word", "yolo-green", "observed"]),
      SchemaTransformation.transform({
        decode: (basis) => basis === "captain-word" ? "owner-word" : basis,
        encode: (basis) => basis
      })
    )
  ),
  head: Schema.String,
  green: Schema.Array(Schema.String),
  stage: Schema.Literals(["updating", "checks-running", "conflicted", "check-failed", "merged"]),
  detail: Schema.optional(Schema.String),
  mergeCommit: Schema.optional(Schema.String),
  mergedAt: Schema.optional(Schema.String)
})
export type MergeRecord = typeof MergeRecord.Type
