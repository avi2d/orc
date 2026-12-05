import { Schema } from "effect"
import { themes } from "./captures"
import { nativeCaseIds } from "./native-cases"

export const ordinal = Schema.Int.check(Schema.isGreaterThan(0))
const check = Schema.Struct({
  element: Schema.NonEmptyString, locator: Schema.NonEmptyString,
  bounds: Schema.Tuple([Schema.Int, Schema.Int, Schema.Int, Schema.Int]),
  expected: Schema.NonEmptyString, observed: Schema.String,
  visible: Schema.Boolean, passed: Schema.Boolean
})
export const duration = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 31_536_000_000 }))
const frame = Schema.Struct({
  step: ordinal, frame: ordinal, action: Schema.NonEmptyString, locator: Schema.NonEmptyString,
  startedAt: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)),
  durationMs: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  checks: Schema.NonEmptyArray(check)
})
const themeRun = { theme: Schema.Literals(themes), frames: Schema.Array(frame) }
const unknownReads = Schema.NonEmptyArray(Schema.NonEmptyString)
const themeResult = Schema.Union([
  Schema.Struct({ ...themeRun, outcome: Schema.Literals(["passed", "assertion-failed", "launcher-failed"]) }),
  Schema.Struct({ ...themeRun, outcome: Schema.Literal("unknown-read"), unknownReads })
])
const manifest = Schema.Struct({
  caseId: Schema.Literals(nativeCaseIds), durationMs: duration, themes: Schema.Array(themeResult)
})

export type Observation = typeof check.Type
export type Frame = typeof frame.Type
export type ThemeResult = typeof themeResult.Type
export const decodeFrame = Schema.decodeUnknownSync(Schema.fromJsonString(frame))
export const decodeUnknownReads = Schema.decodeUnknownSync(Schema.fromJsonString(unknownReads))
export const decodeCaseResult = Schema.decodeUnknownSync(Schema.fromJsonString(manifest), { onExcessProperty: "error" })
