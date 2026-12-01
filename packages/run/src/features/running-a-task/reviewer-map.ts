import { Effect, Schema } from "effect"
import type { SandboxKind } from "../../shared/sandbox/index"
import { authorReviewer, defaultCredentialOf, providerOfModel, type OrcConfig, type ProviderRoom, type ReviewerMap, type ReviewerName, type RoomReading } from "../../shared/config/index"

export const reviewSlots = [
  { list: "otherFamily", name: "review 1 (other family)" },
  { list: "sameFamily", name: "review 2 (same family)" }
] as const
export type ReviewSlot = typeof reviewSlots[number]

export class NoReviewerRoom extends Schema.TaggedError<NoReviewerRoom>()("NoReviewerRoom", {
  message: Schema.String,
  writerModel: Schema.String
}) {}

interface PassedModel {
  readonly model: string
  readonly reason: string
}

interface ReviewerChoice {
  readonly slot: ReviewSlot
  readonly model: string
  readonly position: number
  readonly passed: ReadonlyArray<PassedModel>
}

const reviewerModelOf = (name: ReviewerName, writerModel: string): string => name === authorReviewer ? writerModel : name

const reviewerListOf = (map: ReviewerMap, writerModel: string, slot: ReviewSlot): ReadonlyArray<ReviewerName> =>
  (Object.hasOwn(map, writerModel) ? map[writerModel] : map.default)[slot.list]

const passedText = (passed: ReadonlyArray<PassedModel>): string =>
  passed.map(({ model, reason }) => model + " (" + reason + ")").join("; ")

export const pickReviewer = (
  map: ReviewerMap,
  writerModel: string,
  slot: ReviewSlot,
  roomOf: (model: string) => ProviderRoom
): Effect.Effect<ReviewerChoice, NoReviewerRoom> => {
  const passed: Array<PassedModel> = []
  for (const [index, name] of reviewerListOf(map, writerModel, slot).entries()) {
    const model = reviewerModelOf(name, writerModel)
    const room = roomOf(model)
    if (room.kind === "room") {
      return Effect.succeed({ slot, model, position: index + 1, passed })
    }
    passed.push({ model, reason: room.reason })
  }
  return Effect.fail(new NoReviewerRoom({
    writerModel,
    message: slot.name + " of the change " + writerModel + " implemented has no model left: " + passedText(passed)
  }))
}

// The nono sandbox carries a key only from a Pi login with a nono entry, so no other reviewer can run inside it.
const sandboxRefusal = (provider: OrcConfig["providers"][number], sandbox: SandboxKind): string | null => {
  if (sandbox === "none") return null
  if (provider.credential !== "pi-login") return "the nono sandbox carries only a Pi login, and " + provider.id + " is a " + provider.credential + " provider"
  return provider.nono === undefined ? "the nono sandbox needs a nono entry, and " + provider.id + " has none" : null
}

export const modelRoom = (config: Pick<OrcConfig, "file" | "providers">, sandbox: SandboxKind, reading: RoomReading) => (model: string): ProviderRoom => {
  const id = providerOfModel(model)
  const provider = config.providers.find((candidate) => candidate.id === id)
  if (provider === undefined) {
    return { kind: "no-room", reason: "switched off, as " + config.file + " lists no provider " + id }
  }
  const refusal = sandboxRefusal(provider, sandbox)
  return refusal === null ? reading({ provider: id, credential: defaultCredentialOf(provider, Bun.env, config.file) }) : { kind: "no-room", reason: refusal }
}

export const chosenReviewerLine = (choice: ReviewerChoice): string =>
  "orc: " + choice.slot.name + " runs on " + choice.model + ", entry " + choice.position.toString() + " of its list"
  + (choice.passed.length === 0 ? "" : ", after passing over " + passedText(choice.passed))
