import type { Database } from "bun:sqlite"
import { Result } from "effect"
import { sqlite, type StoreResult } from "./result"

const indexName = "completed_reviews_by_head"
export const reviewInputSql = "record -> '$.input.review'"
export const reviewResultSql = "result -> '$.outcome.value'"
export const reviewHeadSql = "record ->> '$.input.review.head'"
export const completedReviewSql = `
  record ->> '$.operation' = 'review.run'
  AND result ->> '$.outcome.status' = 'confirmed'
  AND result ->> '$.outcome.value.version' = 'review-result.v1'
  AND result ->> '$.outcome.value.status' = 'Completed'
  AND result ->> '$.outcome.value.head' = ${reviewHeadSql}
  AND result ->> '$.outcome.value.base' = record ->> '$.input.review.base'
  AND result ->> '$.outcome.value.mergeBase' = record ->> '$.input.review.mergeBase'
`

export const migrateReviewLookup = (db: Database): StoreResult<void> =>
  Result.gen(function*() {
    const exists = yield* sqlite(() =>
      db.query("SELECT 1 FROM sqlite_schema WHERE type = 'index' AND name = ?").get(indexName)
    )
    if (exists !== null) return
    yield* sqlite(() => {
      db.run(`
        CREATE INDEX IF NOT EXISTS ${indexName} ON commands (${reviewHeadSql}) WHERE ${completedReviewSql}
      `)
    })
  })
