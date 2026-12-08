import { type Effect, Exit, Schema } from "effect"
import { AttemptV1, CommandKeyV1, EpochMilliseconds, Id, QuestionRevision, QuestionV1, TaskV1 } from "./records"

export const ProposalV1 = Schema.Struct({
  state: Schema.Literals(["open", "closed", "merged", "locked"]),
  headSha: Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/)),
  targetBranch: Schema.NonEmptyString,
  checkState: Schema.NullOr(Schema.Literals(["ERROR", "EXPECTED", "FAILURE", "PENDING", "SUCCESS"])),
  draft: Schema.Boolean,
  mergeable: Schema.Union([
    Schema.Struct({ status: Schema.Literal("yes"), reason: Schema.Literal("ready") }),
    Schema.Struct({ status: Schema.Literal("unknown"), reason: Schema.Literal("unknown") }),
    Schema.Struct({
      status: Schema.Literal("no"),
      reason: Schema.Literals(["closed", "merged", "locked", "draft", "conflicts", "approval", "checks", "restricted"])
    })
  ])
})

type Proposal = typeof ProposalV1.Type
export const proposalMergeability = (
  state: Proposal["state"], draft: Proposal["draft"], mergeable: Proposal["mergeable"]
): Proposal["mergeable"] =>
  state !== "open" ? { status: "no", reason: state }
    : draft ? { status: "no", reason: "draft" } : mergeable

const decodeProposal = Schema.decodeUnknownExit(ProposalV1)
const isProposal = (value: unknown) => Exit.isSuccess(decodeProposal(value, { onExcessProperty: "error" }))
const Query = Schema.Struct({ kind: Id, objectId: Id })
const Observed = Schema.Struct({ observedAt: EpochMilliseconds, value: Schema.Json })
const NoObservation = Schema.Struct({ reason: Id })

export const ObservationV1 = Schema.Struct({
  schema: Schema.Literal("orc.observation.v1"),
  ...Query.fields,
  reading: Schema.Union([
    Schema.Struct({ status: Schema.Literals(["fresh", "stale"]), ...Observed.fields }),
    Schema.Struct({ status: Schema.Literals(["unknown", "unsupported"]), ...NoObservation.fields })
  ])
}).check(Schema.makeFilter(({ kind, reading }) =>
  kind !== "proposal" || (reading.status !== "fresh" && reading.status !== "stale") || isProposal(reading.value)
    ? undefined : "Expected a v1 proposal value"
))

export const CommandV1 = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("execute"), key: CommandKeyV1, operation: Id, input: Schema.JsonObject }),
  Schema.Struct({ kind: Schema.Literal("answer-question"), key: CommandKeyV1, ...QuestionRevision.fields, words: Id })
])

export const CommandResultV1 = Schema.Struct({
  key: CommandKeyV1,
  outcome: Schema.Union([
    Schema.Struct({ status: Schema.Literal("confirmed"), value: Schema.Json }),
    Schema.Struct({ status: Schema.Literals(["rejected", "unknown", "unsupported"]), reason: Id })
  ])
})

export const AdapterRequestV1 = Schema.Struct({
  schema: Schema.Literal("orc.adapter.request.v1"),
  queries: Schema.Array(Query),
  commands: Schema.Array(CommandV1)
})

export const AdapterResponseV1 = Schema.Struct({
  schema: Schema.Literal("orc.adapter.response.v1"),
  observations: Schema.Array(ObservationV1),
  results: Schema.Array(CommandResultV1)
})

export { AttemptV1, CommandKeyV1, EpochMilliseconds, QuestionV1, TaskV1 }

const decodeTaskRecord = Schema.decodeUnknownEffect(TaskV1)
const decodeAttemptRecord = Schema.decodeUnknownEffect(AttemptV1)
const decodeQuestionRecord = Schema.decodeUnknownEffect(QuestionV1)

export const decodeTask = (input: unknown): Effect.Effect<typeof TaskV1.Type, Schema.SchemaError> => decodeTaskRecord(input, { onExcessProperty: "error" })
export const decodeAttempt = (input: unknown): Effect.Effect<typeof AttemptV1.Type, Schema.SchemaError> => decodeAttemptRecord(input, { onExcessProperty: "error" })
export const decodeQuestion = (input: unknown): Effect.Effect<typeof QuestionV1.Type, Schema.SchemaError> => decodeQuestionRecord(input, { onExcessProperty: "error" })

const decodeRequest = Schema.decodeUnknownEffect(Schema.fromJsonString(AdapterRequestV1))
const decodeResponse = Schema.decodeUnknownEffect(Schema.fromJsonString(AdapterResponseV1))

export const decodeAdapterRequest = (input: unknown): Effect.Effect<typeof AdapterRequestV1.Type, Schema.SchemaError> => decodeRequest(input, { onExcessProperty: "error" })
export const decodeAdapterResponse = (input: unknown): Effect.Effect<typeof AdapterResponseV1.Type, Schema.SchemaError> => decodeResponse(input, { onExcessProperty: "error" })
