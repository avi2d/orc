import { Schema } from "effect"
import { CommandKeyV1, EpochMilliseconds, Id, QuestionRevision } from "./records"

export { AttemptV1, CommandKeyV1, QuestionV1, TaskV1 } from "./records"

const Query = Schema.Struct({ kind: Id, objectId: Id })
const Observed = Schema.Struct({ observedAt: EpochMilliseconds, value: Schema.Json })
const NoObservation = Schema.Struct({ reason: Id })

export const ObservationV1 = Schema.Struct({
  schema: Schema.Literal("orc.observation.v1"),
  ...Query.fields,
  reading: Schema.Union([
    Schema.Struct({ status: Schema.Literal("fresh"), ...Observed.fields }),
    Schema.Struct({ status: Schema.Literal("stale"), ...Observed.fields }),
    Schema.Struct({ status: Schema.Literal("unknown"), ...NoObservation.fields }),
    Schema.Struct({ status: Schema.Literal("unsupported"), ...NoObservation.fields })
  ])
})

const Command = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("execute"), key: CommandKeyV1, operation: Id, input: Schema.JsonObject }),
  Schema.Struct({ kind: Schema.Literal("answer-question"), key: CommandKeyV1, ...QuestionRevision.fields, words: Id })
])

const CommandResult = Schema.Struct({
  key: CommandKeyV1,
  outcome: Schema.Union([
    Schema.Struct({ status: Schema.Literal("confirmed"), value: Schema.Json }),
    Schema.Struct({ status: Schema.Literal("rejected"), reason: Id }),
    Schema.Struct({ status: Schema.Literal("unknown"), reason: Id }),
    Schema.Struct({ status: Schema.Literal("unsupported"), reason: Id })
  ])
})

export const AdapterRequestV1 = Schema.Struct({
  schema: Schema.Literal("orc.adapter.request.v1"),
  queries: Schema.Array(Query),
  commands: Schema.Array(Command)
})

export const AdapterResponseV1 = Schema.Struct({
  schema: Schema.Literal("orc.adapter.response.v1"),
  observations: Schema.Array(ObservationV1),
  results: Schema.Array(CommandResult)
})

const decodeRequest = Schema.decodeUnknownEffect(Schema.fromJsonString(AdapterRequestV1))
const decodeResponse = Schema.decodeUnknownEffect(Schema.fromJsonString(AdapterResponseV1))

export const decodeAdapterRequest = (input: unknown) => decodeRequest(input, { onExcessProperty: "error" })
export const decodeAdapterResponse = (input: unknown) => decodeResponse(input, { onExcessProperty: "error" })
