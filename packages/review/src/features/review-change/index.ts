import { type Array as Arr, Effect, Result } from "effect"
import type { PickedReviewer, ReviewFinding, ReviewInputV1, ReviewResultV1, ReviewTurnProblem } from "../../shared/review-contract/index"
import { reviewPrompt } from "../../shared/review-prompt/index"
import { pickReviewers } from "./pick-reviewers"
import type { AgentRunner, RoomReader } from "./ports"
import { reviewTurn } from "./review-turn"

export type { AgentRunner, ReviewAgentRequest, RoomReader } from "./ports"

const resultFor = ({ base, mergeBase, head }: ReviewInputV1) =>
  ({ version: "review-result.v1", base, mergeBase, head }) satisfies Pick<Extract<ReviewResultV1, { readonly status: "Completed" }>, "version" | "base" | "mergeBase" | "head">

const firstTurnFailure = (input: ReviewInputV1, reason: ReviewTurnProblem): ReviewResultV1 => {
  switch (reason.kind) {
    case "no-room":
    case "sign-in":
      return { ...resultFor(input), status: "Blocked", reason }
    case "agent":
    case "invalid-reply":
      return { ...resultFor(input), status: "Failed", reason }
  }
}

const mergeFindings = (held: Array<ReviewFinding>, later: ReadonlyArray<ReviewFinding>): void => {
  for (const finding of later) {
    if (!held.some(({ file, topic }) => file === finding.file && topic === finding.topic)) held.push(finding)
  }
}

export const reviewChange = Effect.fnUntraced(function*<E>(
  input: ReviewInputV1,
  { roomOf, runAgent }: { readonly roomOf: RoomReader; readonly runAgent: AgentRunner<E> }
): Effect.fn.Return<ReviewResultV1, E> {
  const result = resultFor(input)
  const picked = pickReviewers(input, roomOf)
  if (Result.isFailure(picked)) return { ...result, status: "Blocked", reason: picked.failure }

  const [first, ...later] = picked.success
  const revision = { repo: input.repo, base: input.base, mergeBase: input.mergeBase, head: input.head }
  const prompt = reviewPrompt(input)
  const firstReply = yield* reviewTurn({ reviewer: first, revision, prompt }, runAgent)
  if (Result.isFailure(firstReply)) return firstTurnFailure(input, firstReply.failure)

  const completed: Arr.NonEmptyArray<PickedReviewer> = [first]
  const findings: Array<ReviewFinding> = []
  mergeFindings(findings, firstReply.success)
  for (const reviewer of later) {
    const reply = yield* reviewTurn({ reviewer, revision, prompt }, runAgent)
    if (Result.isFailure(reply)) return { ...result, status: "Incomplete", findings, completed, reason: reply.failure }
    mergeFindings(findings, reply.success)
    completed.push(reviewer)
  }
  return { ...result, status: "Completed", findings, completed }
})
