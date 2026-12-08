import { Effect, Equal, Schema } from "effect"
import { RunnerError } from "../../shared/process/index"
import { decoder, type Executor, sql } from "./database"
import type { AttemptKey } from "./identity"
import { hasSlot } from "./slots"

const jsonObject = decoder(Schema.fromJsonString(Schema.JsonObject))
const readReceipt = decoder(Schema.NullOr(Schema.Struct({
  input: Schema.String,
  result: Schema.NullOr(Schema.String)
})))

const bindings = ({ homeId, taskId, attemptId, action }: AttemptKey) =>
  ({ $home: homeId, $task: taskId, $attempt: attemptId, $action: action })

const matchingKey = "home_id = $home AND task_id = $task AND attempt_id = $attempt AND action = $action"

const makeReviewReceipts = (executor: Executor) => {
  const { db, machine } = executor
  return {
    accept: (key: AttemptKey, input: Schema.JsonObject) =>
      sql("accept the review", () => db.transaction(() => {
        const params = bindings(key)
        const existing = readReceipt(db.query("SELECT input, result FROM review_receipts WHERE " + matchingKey).get(params))
        if (existing !== null) {
          if (!Equal.equals(jsonObject(existing.input), input)) return { kind: "conflict" } as const
          return existing.result === null
            ? { kind: "pending" } as const
            : { kind: "saved", result: jsonObject(existing.result) } as const
        }
        if (!Object.hasOwn(machine.homes, key.homeId)) return null
        db.query(`INSERT INTO review_receipts (home_id, task_id, attempt_id, action, input)
          VALUES ($home, $task, $attempt, $action, $input)`).run({ ...params, $input: JSON.stringify(input) })
        return { kind: "accepted" } as const
      }).immediate()).pipe(Effect.flatMap((receipt) => receipt === null
        ? Effect.fail(new RunnerError({ detail: "The executor does not serve this review's home" }))
        : Effect.succeed(receipt))),
    save: (key: AttemptKey, result: Schema.JsonObject) =>
      sql("save the review result", () =>
        db.query("UPDATE review_receipts SET result = $result WHERE " + matchingKey + " AND result IS NULL AND running = 0")
          .run({ ...bindings(key), $result: JSON.stringify(result) }).changes === 1
      ).pipe(Effect.flatMap((saved) => saved ? Effect.void
        : Effect.fail(new RunnerError({ detail: "Saving a result requires a pending review with no slot" })))),
    reserveSlot: (key: AttemptKey) =>
      Effect.acquireRelease(
        sql("reserve the review slot", () => db.transaction(() => {
          if (!hasSlot(executor, key.homeId)) return false
          const update = db.query("UPDATE review_receipts SET running = 1 WHERE " + matchingKey + " AND result IS NULL AND running = 0")
            .run(bindings(key))
          return update.changes === 1 ? true : null
        }).immediate()).pipe(Effect.flatMap((reserved) => reserved === null
          ? Effect.fail(new RunnerError({ detail: "Reserving a slot requires a pending review without a slot" }))
          : Effect.succeed(reserved))),
        (reserved) => reserved ? sql("release the review slot", () => {
          db.query("UPDATE review_receipts SET running = 0 WHERE " + matchingKey).run(bindings(key))
        }).pipe(Effect.catchTag("RunnerError", ({ detail }) => Effect.logError(detail))) : Effect.void
      )
  }
}

export const reviewReceipts: typeof makeReviewReceipts = makeReviewReceipts
