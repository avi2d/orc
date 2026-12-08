import { readReviewConfig } from "@avi2dg/orc-schema"
import { Effect } from "effect"
import { type GitReader, ReviewInputError } from "./git"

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
  const review = yield* readReviewConfig(text).pipe(
    Effect.mapError((error) => new ReviewInputError({ reason: "rules", message: `Invalid ${configPath} at base ${baseSha}: ${error.detail}` }))
  )
  return review?.path_instructions ?? []
})
