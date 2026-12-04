import { Schema } from "effect"
import { themes } from "./captures"
import { caseId } from "./pilot"

export const ordinal = Schema.Int.check(Schema.isGreaterThan(0))
const check = Schema.Struct({
  property: Schema.NonEmptyString, locator: Schema.NonEmptyString, observed: Schema.String, passed: Schema.Boolean
})
const frame = Schema.Struct({
  step: ordinal, frame: ordinal, action: Schema.NonEmptyString, locator: Schema.NonEmptyString,
  checks: Schema.NonEmptyArray(check)
})
const themeResult = Schema.Struct({
  theme: Schema.Literals(themes),
  outcome: Schema.Literals(["passed", "assertion-failed", "launcher-failed"]),
  frames: Schema.Array(frame)
})
const manifest = Schema.Struct({ caseId: Schema.Literal(caseId), themes: Schema.Array(themeResult) })

export type Observation = typeof check.Type
export type Frame = typeof frame.Type
export type ThemeResult = typeof themeResult.Type
export const decodeFrame = Schema.decodeUnknownSync(Schema.fromJsonString(frame))
export const decodeCaseResult = Schema.decodeUnknownSync(Schema.fromJsonString(manifest), { onExcessProperty: "error" })
