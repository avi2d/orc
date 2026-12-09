import type { Effect } from "effect"
import type { PickedReviewer, ReviewInputV1, ReviewTurnProblem } from "../../shared/review-contract/index"

type ReviewerRoom = { readonly kind: "room" } | { readonly kind: "no-room"; readonly reason: string }

export type RoomReader = (model: string) => ReviewerRoom

export interface ReviewAgentRequest {
  readonly revision: Pick<ReviewInputV1, "repo" | "base" | "mergeBase" | "head">
  readonly reviewer: PickedReviewer
  readonly prompt: string
  readonly resumeSession: string | null
}

type ReviewAgentReply =
  | { readonly kind: "reply"; readonly text: string | null; readonly session: string | null }
  | { readonly kind: Exclude<ReviewTurnProblem["kind"], "invalid-reply">; readonly message: string }

export type AgentRunner<E = never> = (request: ReviewAgentRequest) => Effect.Effect<ReviewAgentReply, E>
