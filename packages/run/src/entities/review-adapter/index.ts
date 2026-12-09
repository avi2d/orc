import { Effect, FileSystem, Schema, Scope } from "effect"
import { openExecutor, reviewReceipts } from "../executor/index"
import { runProtectedReview, type ProtectedReview } from "./pi-review"
import type { OrcRunError } from "../../shared/lib/index"

export type { ProtectedReview } from "./pi-review"
import { type AdapterResponseV1, CommandKeyV1, type CommandV1, decodeAdapterRequest } from "../../shared/dispatch-contract/index"

const operation = "review.run"
const Id = CommandKeyV1.fields.action

// A new review (even at the same commit) needs a new request ID. Retries keep
// the entire command unchanged. The runner owns the review payload and result
// formats; this adapter owns the envelope and delivery receipts.
const ReviewRun = Schema.Struct({
  kind: Schema.Literal("execute"),
  operation: Schema.Literal(operation),
  key: Schema.Struct({ ...CommandKeyV1.fields, attemptId: Id }),
  input: Schema.Struct({ reviewRequestId: Id, review: Schema.JsonObject })
}).check(Schema.makeFilter(({ key, input }) =>
  key.action === `${operation}:${input.reviewRequestId}` || "Expected review.run:<reviewRequestId> as the action ID"
))

const decodeRun = Schema.decodeUnknownEffect(ReviewRun)
type ReviewRun = typeof ReviewRun.Type
export type ReviewRunner<R = never> = (command: ReviewRun) => Effect.Effect<Schema.JsonObject, ReviewProofUnavailable, R>

export class ReviewProofUnavailable extends Schema.TaggedError<ReviewProofUnavailable>()("ReviewProofUnavailable", {}) {}

type Acceptance =
  | { readonly kind: "accepted" }
  | { readonly kind: "pending" }
  | { readonly kind: "conflict" }
  | { readonly kind: "rejected"; readonly reason: string }
  | { readonly kind: "saved"; readonly result: Schema.JsonObject }

export interface ReviewReceipts {
  // The home SQLite store must atomically bind the full key to the input.
  // Only the call that durably creates the receipt may return `accepted`.
  // A replay returns `pending` or `saved`; different input returns `conflict`.
  // Unverifiable state is an error, not permission to accept again.
  readonly accept: (command: ReviewRun) => Effect.Effect<Acceptance, ReviewProofUnavailable>
  // Attach the result to the accepted key durably before acknowledging it.
  readonly save: (key: ReviewRun["key"], result: Schema.JsonObject) => Effect.Effect<void, ReviewProofUnavailable>
}

interface ReviewPorts<R> {
  readonly receipts: ReviewReceipts
  readonly run: ReviewRunner<R>
}

type Command = typeof CommandV1.Type
type Response = typeof AdapterResponseV1.Type
type Outcome = Response["results"][number]["outcome"]

const unconfirmed = { status: "unknown", reason: "No saved review result for this command" } satisfies Outcome
const confirmed = (value: Schema.JsonObject): Outcome => ({ status: "confirmed", value })

const runReview = <R>({ receipts, run }: ReviewPorts<R>, command: Command): Effect.Effect<Outcome, never, R> => {
  if (command.kind !== "execute" || command.operation !== operation) {
    return Effect.succeed({ status: "unsupported", reason: "The review adapter only executes review.run" })
  }
  return Effect.gen(function*() {
    const review = yield* decodeRun(command, { onExcessProperty: "error" })
    const acceptance = yield* receipts.accept(review)
    switch (acceptance.kind) {
      case "pending": return unconfirmed
      case "rejected": return { status: "rejected", reason: acceptance.reason } satisfies Outcome
      case "conflict": return { status: "rejected", reason: "The command key is bound to different review input" } satisfies Outcome
      case "saved": return confirmed(acceptance.result)
      case "accepted": {
        const result = yield* run(review)
        yield* receipts.save(review.key, result)
        return confirmed(result)
      }
    }
  }).pipe(Effect.catchTags({
    ReviewProofUnavailable: () => Effect.succeed(unconfirmed),
    SchemaError: () => Effect.succeed({ status: "rejected", reason: "Expected an attempt and a matching review.run action and request ID" } satisfies Outcome)
  }))
}

export const makeReviewAdapter = <R = never>(ports: ReviewPorts<R>) => (message: unknown): Effect.Effect<Response, Schema.SchemaError, R> =>
  Effect.gen(function*() {
    const request = yield* decodeAdapterRequest(message)
    const results = yield* Effect.forEach(request.commands, (command) =>
      runReview(ports, command).pipe(Effect.map((outcome) => ({ key: command.key, outcome }))))
    const observations = request.queries.map((query): Response["observations"][number] => ({
      schema: "orc.observation.v1", ...query, reading: { status: "unsupported", reason: "The review adapter does not read queries" }
    }))
    return { schema: "orc.adapter.response.v1", results, observations }
  })

interface ReviewService {
  readonly executorDir: string
  readonly resolveProtectedReview: (key: ReviewRun["key"]) => Effect.Effect<ProtectedReview | null, OrcRunError>
  readonly quotaExecutable?: string
}

const unavailable = () => new ReviewProofUnavailable()

export const serveReview = Effect.fnUntraced(function*({ executorDir, resolveProtectedReview, quotaExecutable }: ReviewService, message: unknown) {
  const fs = yield* FileSystem.FileSystem
  const receipts: ReviewReceipts = {
    accept: ({ key, input }) => openExecutor(executorDir, (executor) => reviewReceipts(executor).accept(key, input)).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.mapError(unavailable)
    ),
    save: (key, result) => openExecutor(executorDir, (executor) => reviewReceipts(executor).save(key, result)).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.mapError(unavailable)
    )
  }
  return yield* makeReviewAdapter({
    receipts,
    run: ({ key, input }) => openExecutor(executorDir, (executor) => Effect.scoped(Effect.gen(function*() {
      const context = yield* resolveProtectedReview(key)
      const scope = yield* Scope.Scope
      const executorReceipts = reviewReceipts(executor)
      return yield* runProtectedReview(input.review, context, ({ revision, reviewer }) => executorReceipts.reserveSlot(key, {
        version: "review-result.v1", status: "Failed",
        base: revision.base, mergeBase: revision.mergeBase, head: revision.head,
        reason: { kind: "agent", message: "interrupted", slot: reviewer.slot, model: reviewer.model }
      }).pipe(
        Effect.provideService(Scope.Scope, scope),
        Effect.mapError(unavailable)
      ), quotaExecutable)
    }))).pipe(Effect.mapError(unavailable))
  })(message)
})
