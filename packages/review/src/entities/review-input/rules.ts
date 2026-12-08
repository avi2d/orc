import { Effect, Schema } from "effect"
import { type GitReader, ReviewInputError } from "./git"

const nonBlank = Schema.String.check(Schema.makeFilter((text) => text.trim() !== "" || "Must not be blank."))
const isPathSegment = (segment: string): boolean => segment !== "" && segment !== "." && segment !== ".."
const ruleFilePath = Schema.String.check(Schema.makeFilter((path) =>
  (!path.includes("\\") && !path.includes("\0") && path.split("/").every(isPathSegment))
    || "Expected a repository-relative path without traversal."
))

const projectRuleSettings = Schema.Struct({
  version: Schema.Literal(1),
  rules: Schema.optional(Schema.Struct({
    files: Schema.optional(Schema.Array(ruleFilePath)),
    paths: Schema.optional(Schema.Array(Schema.Struct({ path: nonBlank, instructions: nonBlank })))
  }))
})
const decodeSettings = Schema.decodeUnknownEffect(Schema.fromJsonString(projectRuleSettings))
const settingsPath = ".orc-review.json"

const readBaseFile = Effect.fnUntraced(function*(git: GitReader, baseSha: string, path: string) {
  const entry = yield* git(["ls-tree", "--full-tree", "-z", "--format=%(objectmode)%x00%(objectname)", baseSha, "--", ":(literal)" + path])
  if (entry === "") return undefined
  const [mode, oid] = entry.split("\0")
  if ((mode !== "100644" && mode !== "100755") || !oid) {
    return yield* new ReviewInputError({ reason: "rules", message: `${path} is not a regular file at base ${baseSha}.` })
  }
  return yield* git(["cat-file", "blob", oid])
})

const readRequiredRule = Effect.fnUntraced(function*(git: GitReader, baseSha: string, path: string) {
  const instructions = yield* readBaseFile(git, baseSha, path)
  if (instructions === undefined) {
    return yield* new ReviewInputError({ reason: "rules", message: `${path} is missing at base ${baseSha}.` })
  }
  return { path, instructions }
})

export const readBaseRules = Effect.fnUntraced(function*(git: GitReader, baseSha: string) {
  const text = yield* readBaseFile(git, baseSha, settingsPath)
  if (text === undefined) return { files: [], paths: [] }
  const { rules } = yield* decodeSettings(text).pipe(Effect.mapError((error) =>
    new ReviewInputError({ reason: "rules", message: `Invalid ${settingsPath} at base ${baseSha}: ${error.message}` })
  ))
  const files = yield* Effect.forEach(rules?.files ?? [], (path) => readRequiredRule(git, baseSha, path))
  return { files, paths: rules?.paths ?? [] }
})
