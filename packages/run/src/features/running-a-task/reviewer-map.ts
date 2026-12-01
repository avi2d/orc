import { Effect, Schema } from "effect"
import type { SandboxKind } from "../../shared/sandbox/index"
import { authorReviewer, defaultCredentialOf, providerOfModel, type OrcConfig, type ProviderRoom, type ReviewerMap, type ReviewerName, type RoomReading } from "../../shared/config/index"

export const reviewSlots = [
  { list: "otherFamily", name: "review 1 (other family)" },
  { list: "sameFamily", name: "review 2 (same family)" }
] as const
export type ReviewSlot = typeof reviewSlots[number]

export interface ChangeWriters {
  readonly writerModel: string
  readonly otherWriters: ReadonlyArray<string>
}

export class NoReviewerRoom extends Schema.TaggedError<NoReviewerRoom>()("NoReviewerRoom", {
  message: Schema.String,
  writerModel: Schema.String,
  otherWriters: Schema.Array(Schema.String)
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

const familyOf = (map: ReviewerMap, writer: string): ReadonlyArray<string> =>
  [writer, ...reviewerListOf(map, writer, reviewSlots[1]).map((name) => reviewerModelOf(name, writer))]

const writersOf = ({ writerModel, otherWriters }: ChangeWriters): ReadonlyArray<string> =>
  [writerModel, ...otherWriters.filter((writer) => writer !== writerModel)]

const writersText = (writers: ReadonlyArray<string>): string =>
  writers.length < 2 ? writers.join("") : writers.slice(0, -1).join(", ") + " and " + writers.at(-1)

const roomFor = (map: ReviewerMap, writers: ChangeWriters, slot: ReviewSlot, roomOf: (model: string) => ProviderRoom) => (model: string): ProviderRoom => {
  const sharing = slot.list === "otherFamily" ? writersOf(writers).find((writer) => familyOf(map, writer).includes(model)) : undefined
  return sharing === undefined ? roomOf(model) : { kind: "no-room", reason: "the family of " + sharing + ", which wrote commits on the change" }
}

export const pickReviewer = (
  map: ReviewerMap,
  writers: ChangeWriters,
  slot: ReviewSlot,
  roomOf: (model: string) => ProviderRoom
): Effect.Effect<ReviewerChoice, NoReviewerRoom> => {
  const passed: Array<PassedModel> = []
  const roomOfModel = roomFor(map, writers, slot, roomOf)
  for (const [index, name] of reviewerListOf(map, writers.writerModel, slot).entries()) {
    const model = reviewerModelOf(name, writers.writerModel)
    const room = roomOfModel(model)
    if (room.kind === "room") {
      return Effect.succeed({ slot, model, position: index + 1, passed })
    }
    passed.push({ model, reason: room.reason })
  }
  return Effect.fail(new NoReviewerRoom({
    writerModel: writers.writerModel,
    otherWriters: writersOf(writers).slice(1),
    message: slot.name + " of the change " + writersText(writersOf(writers)) + " wrote has no model left: " + passedText(passed)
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
