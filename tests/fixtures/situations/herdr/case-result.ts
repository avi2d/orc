import { Schema } from "effect"
import { themes } from "./captures"
import { assertionKind, caseId, qaseId, slug } from "./case-schema"

const assertionFailure = Schema.Struct({ step: Schema.Int.check(Schema.isGreaterThan(0)), assertion: assertionKind })
const result = Schema.Union([
  Schema.Struct({ outcome: Schema.Literal("passed") }),
  Schema.Struct({ outcome: Schema.Literal("assertion-failed"), failure: assertionFailure }),
  Schema.Struct({ outcome: Schema.Literal("launcher-failed") })
])
const themeResult = Schema.Struct({
  theme: Schema.Literals(themes),
  captures: Schema.Array(slug),
  result
})

const manifest = Schema.Struct({
  caseId, qaseId,
  themes: Schema.Array(themeResult)
})

const versions = Schema.Struct({ app: Schema.String, core: Schema.String, bun: Schema.String, font: Schema.String })
export const decodeVersions = Schema.decodeUnknownSync(Schema.fromJsonString(versions))

export type CaseResult = typeof manifest.Type
export type ThemeResult = typeof themeResult.Type
export type Outcome = typeof result.Type
export const decodeCaseResult = Schema.decodeUnknownSync(Schema.fromJsonString(manifest), { onExcessProperty: "error" })
export const decodeAssertionFailure = Schema.decodeUnknownSync(Schema.fromJsonString(assertionFailure), { onExcessProperty: "error" })

export const evidenceName = (checkpoint: string, theme: typeof themeResult.Type.theme): string =>
  [checkpoint, theme, "actual.png"].join("--")
