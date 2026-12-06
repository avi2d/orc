import { Schema } from "effect"
import { ReviewerWait } from "../../entities/run-history/index"
import { RecordedReview } from "./review-outcome"

const ReviewWaitCheckpoint = Schema.Struct({
  ...ReviewerWait.fields,
  appliedSendBackIds: Schema.Array(Schema.String),
  sentPerRound: Schema.Array(RecordedReview.fields.findings),
  askUserFindings: RecordedReview.fields.findings,
  repeat: Schema.optional(Schema.Struct({ fixBase: Schema.String, earlierFile: Schema.String }))
})
export type ReviewWaitCheckpoint = typeof ReviewWaitCheckpoint.Type
export { ReviewWaitCheckpoint }
