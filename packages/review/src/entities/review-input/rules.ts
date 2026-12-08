import { Effect, Schema } from "effect"
import { type GitReader, ReviewInputError } from "./git"

const PathRule = Schema.Struct({ path: Schema.String, instructions: Schema.String })
const ReviewConfig = Schema.Struct({
  review: Schema.optional(Schema.NullOr(Schema.Struct({
    path_instructions: Schema.optional(Schema.NullOr(Schema.Array(PathRule)))
  })))
})
const decodeReviewConfig = Schema.decodeUnknownEffect(ReviewConfig)
const configPath = ".no-mistakes.yaml"

const readBaseFile = Effect.fnUntraced(function*(git: GitReader, baseSha: string, path: string) {
  const entry = yield* git(["ls-tree", "--full-tree", "-z", "--format=%(objectmode)%x00%(objectname)", baseSha, "--", ":(literal)" + path])
  if (entry === "") return undefined
  const [mode, oid] = entry.split("\0")
  if ((mode !== "100644" && mode !== "100755") || !oid) {
    return yield* new ReviewInputError({ reason: "rules", message: `${path} is not a regular file at base ${baseSha}.` })
  }
  return yield* git(["cat-file", "blob", oid])
})

export const readBaseRules = Effect.fnUntraced(function*(git: GitReader, baseSha: string) {
  const text = yield* readBaseFile(git, baseSha, configPath)
  if (text === undefined) return []
  const invalid = (detail: string) => new ReviewInputError({ reason: "rules", message: `Invalid ${configPath} at base ${baseSha}: ${detail}` })
  const parsed: unknown = yield* Effect.try({ try: () => Bun.YAML.parse(text), catch: () => invalid("it is not YAML.") })
  const { review } = yield* decodeReviewConfig(parsed).pipe(Effect.mapError((error) => invalid(error.message)))
  return review?.path_instructions ?? []
})
