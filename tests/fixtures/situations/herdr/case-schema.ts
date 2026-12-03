import { Schema } from "effect"
import { stages } from "../manifest"

export const slug = Schema.String.check(Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/))
export const caseId = Schema.String.check(Schema.isPattern(/^[A-Z]{3}-[0-9]{3}$/))
export const qaseId = Schema.Int.check(Schema.isGreaterThan(0))

const action = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("open-agents") }),
  Schema.Struct({ kind: Schema.Literal("select-run"), label: slug }),
  Schema.Struct({ kind: Schema.Literal("open-thread") }),
  Schema.Struct({ kind: Schema.Literal("expand-answer") })
])

export const assertionKind = Schema.Literals([
  "run-listed", "run-stopped", "answer-heading", "question-hidden", "question-inside-answer", "no-delivery"
])

const assertion = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("run-listed"), label: slug }),
  Schema.Struct({ kind: Schema.Literal("run-stopped"), id: slug }),
  Schema.Struct({ kind: Schema.Literals(["answer-heading", "question-hidden", "question-inside-answer", "no-delivery"]) })
])

const nativeCase = Schema.Struct({
  version: Schema.Literal(1),
  id: caseId,
  qaseId,
  preconditions: Schema.Struct({
    situation: slug,
    stage: Schema.Literals(stages),
    replies: Schema.String.check(Schema.isPattern(/^[a-z0-9-]+[.]json$/))
  }),
  steps: Schema.NonEmptyArray(Schema.Struct({
    action,
    expect: Schema.NonEmptyArray(assertion),
    checkpoint: Schema.optional(slug)
  }))
})

const options = { onExcessProperty: "error" } as const
export const decodeCase = Schema.decodeUnknownSync(Schema.fromJsonString(nativeCase), options)
export type NativeCase = typeof nativeCase.Type

const reply = Schema.Struct({ question: Schema.NonEmptyString, answer: Schema.NonEmptyString })
export const decodeReply = Schema.decodeUnknownSync(Schema.fromJsonString(reply), options)
export type SavedExchange = typeof reply.Type
