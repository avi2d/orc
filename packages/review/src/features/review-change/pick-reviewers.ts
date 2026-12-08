import { type Array as Arr, Result } from "effect"
import type { PickedReviewer, ReviewBlock, ReviewInputV1 } from "../../shared/review-contract/index"
import type { RoomReader } from "./ports"

type ReviewerPanel = ReviewInputV1["reviewers"]["default"]
type ReviewerSlot = ReviewerPanel[number]

const panelFor = ({ reviewers, writerModel }: Pick<ReviewInputV1, "reviewers" | "writerModel">): ReviewerPanel => {
  const { byWriter } = reviewers
  return writerModel !== null && byWriter !== undefined && Object.hasOwn(byWriter, writerModel)
    ? byWriter[writerModel]
    : reviewers.default
}

const pickReviewer = (
  { slot, models }: ReviewerSlot,
  writerModel: ReviewInputV1["writerModel"],
  roomOf: RoomReader
): Result.Result<PickedReviewer, ReviewBlock> => {
  const passed: Array<PickedReviewer["passed"][number]> = []
  for (const [index, candidate] of models.entries()) {
    const model = candidate === "author" ? writerModel : candidate
    if (model === null) {
      passed.push({ model: candidate, reason: "no writer model was supplied" })
      continue
    }
    const room = roomOf(model)
    if (room.kind === "room") return Result.succeed({ slot, model, position: index + 1, passed })
    passed.push({ model, reason: room.reason || "No room available." })
  }
  const skipped = passed.map(({ model, reason }) => model + " (" + reason + ")").join("; ")
  return Result.fail({ kind: "no-reviewer-room", slot, message: "No model left for " + slot + ": " + skipped })
}

export const pickReviewers = (
  input: Pick<ReviewInputV1, "reviewers" | "writerModel">,
  roomOf: RoomReader
): Result.Result<Arr.NonEmptyReadonlyArray<PickedReviewer>, ReviewBlock> => {
  const [firstSlot, ...laterSlots] = panelFor(input)
  const first = pickReviewer(firstSlot, input.writerModel, roomOf)
  if (Result.isFailure(first)) return Result.fail(first.failure)
  const picked: Arr.NonEmptyArray<PickedReviewer> = [first.success]
  for (const slot of laterSlots) {
    const next = pickReviewer(slot, input.writerModel, roomOf)
    if (Result.isFailure(next)) return Result.fail(next.failure)
    picked.push(next.success)
  }
  return Result.succeed(picked)
}
