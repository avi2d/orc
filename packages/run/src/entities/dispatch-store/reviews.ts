import type { Database } from "bun:sqlite"
import { ReviewResultV1 } from "@avi2dg/orc-schema"
import { Equal, Result, Schema } from "effect"
import { CommandKeyV1 } from "../../shared/dispatch-contract/index"
import { decoderOf, requireHome, sqlite, type StoreResult } from "./result"
import { completedReviewSql, reviewHeadSql, reviewInputSql, reviewResultSql } from "./review-schema"

const ReviewLookup = Schema.Struct({
  homeId: CommandKeyV1.fields.homeId,
  review: Schema.JsonObject
})

type ReviewRow = { readonly review: string; readonly value: string }

const lookupOf = decoderOf(ReviewLookup)
const readPayload = decoderOf(Schema.fromJsonString(Schema.JsonObject))
const readReviewResult = decoderOf(Schema.fromJsonString(ReviewResultV1))

export interface ReviewReads {
  readonly findReviewResult: (input: typeof ReviewLookup.Type) => StoreResult<Schema.JsonObject | null>
}

export const reviewRecords = (db: Database, homeId: string): ReviewReads => ({
  findReviewResult: (input) =>
    Result.gen(function*() {
      const lookup = yield* lookupOf(input)
      yield* requireHome(homeId, lookup)
      const { review } = lookup
      const head = review.head
      if (typeof head !== "string") return null
      const candidates = yield* sqlite(() =>
        db.query<ReviewRow, [string, string]>(`
          SELECT ${reviewInputSql} AS review, ${reviewResultSql} AS value
          FROM commands
          WHERE ${completedReviewSql}
            AND ${reviewHeadSql} = ?
            AND record ->> '$.key.homeId' = ?
          ORDER BY command_id
        `).all(head, homeId)
      )
      for (const candidate of candidates) {
        const saved = yield* readPayload(candidate.review)
        if (!Equal.equals(saved, review)) continue
        const result = readReviewResult(candidate.value)
        if (Result.isSuccess(result)) return result.success
      }
      return null
    })
})
