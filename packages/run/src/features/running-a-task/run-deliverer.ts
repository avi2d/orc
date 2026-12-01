import { Console, Effect } from "effect"
import type { AgentFile } from "../../entities/agent/index"
import { subprocessPullRequestOpener } from "../../entities/pull-request/index"
import type { ProviderRoom, ReviewerMap, RoomReading, RunDelivery } from "../../shared/config/index"
import { OrcRunError } from "../../shared/lib/index"
import { chosenReviewerLine, pickReviewer, reviewSlots, type ReviewSlot } from "./reviewer-map"
import type { ReviewerPick, ReviewTurns, SandboxOps } from "./run-ops"
import type { RunDeliverer } from "./run-record"

type ModelRoom = (model: string) => ProviderRoom

export type PreparedReviewer =
  | { readonly kind: "fixed"; readonly reviewer: AgentFile }
  | { readonly kind: "map"; readonly reviewer: AgentFile; readonly map: ReviewerMap; readonly roomOf: (reading: RoomReading) => ModelRoom }

export const fixedReviewer = (reviewer: AgentFile): ReviewerPick => (runAgent, { resumedForQuota }) =>
  !resumedForQuota
    ? Effect.succeed({ reviewer, runAgent })
    : Effect.fail(new OrcRunError({ message: "orc: a run waiting for reviewer quota needs reviewers in config.json" }))

interface ReviewerMapOptions {
  readonly map: ReviewerMap
  readonly reviewer: AgentFile
  readonly readRoom: Effect.Effect<ModelRoom>
  readonly openReviewer: (model: string, position: number) => Effect.Effect<SandboxOps["runAgent"], OrcRunError>
}

// Each turn starts a new Pi session, so a reviewer opened once serves later turns without sharing a session with them.
export const mapReviewers = (options: ReviewerMapOptions): ReviewTurns => {
  const opened = new Map<string, SandboxOps["runAgent"]>()
  const turn = (slot: ReviewSlot): ReviewerPick => (_runAgent, { writerModel }) =>
    Effect.gen(function*() {
      const roomOf = yield* options.readRoom
      const choice = yield* pickReviewer(options.map, writerModel, slot, roomOf)
      yield* Console.log(chosenReviewerLine(choice))
      const runAgent = opened.get(choice.model) ?? (yield* options.openReviewer(choice.model, opened.size + 1))
      opened.set(choice.model, runAgent)
      return { reviewer: { ...options.reviewer, model: choice.model }, runAgent }
    })
  return [turn(reviewSlots[0]), turn(reviewSlots[1])]
}

export const subprocessDeliverer = (host: Omit<Parameters<typeof subprocessPullRequestOpener>[0], "gh"> & { readonly maxFixRounds: number }, delivery: RunDelivery, reviewers: ReviewTurns): RunDeliverer => {
  const opener = subprocessPullRequestOpener({ ...host, gh: "gh" })
  return delivery === "direct-PR" ? { kind: "direct-PR", opener, reviewers } : { kind: "orc", opener, reviewers, maxFixRounds: host.maxFixRounds }
}
