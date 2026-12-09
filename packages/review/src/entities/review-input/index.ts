import { Effect } from "effect"
import { reviewGit } from "./git"
import { readReviewDiff, requireReviewCheckout, resolveRange } from "./range"
import { readBaseRules } from "./rules"

export { selectReviewRules } from "./select-rules"

interface ReviewInputRequest {
  readonly repo: string
  readonly base: string
  readonly head: string
}

export const loadReviewInput = Effect.fnUntraced(function*({ repo, base, head }: ReviewInputRequest) {
  const git = reviewGit(repo)
  const range = yield* resolveRange(git, base, head)
  yield* requireReviewCheckout(git, range.headSha)
  const change = yield* readReviewDiff(git, range)
  const rules = yield* readBaseRules(git, range.baseSha)
  yield* requireReviewCheckout(git, range.headSha)
  return { ...range, ...change, rules }
})
