import { Schema } from "effect"

const options = { onExcessProperty: "error" } as const
const reply = Schema.Struct({ question: Schema.NonEmptyString, answer: Schema.NonEmptyString })
export const decodeReply = Schema.decodeUnknownSync(Schema.fromJsonString(reply), options)
export type SavedExchange = typeof reply.Type
