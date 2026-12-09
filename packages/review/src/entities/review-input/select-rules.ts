import type { Effect } from "effect"
import type { readBaseRules } from "./rules"

type PathRules = Effect.Success<ReturnType<typeof readBaseRules>>

export const selectReviewRules = (rules: PathRules, changedPaths: ReadonlyArray<string>): Array<string> =>
  rules.flatMap(({ path, instructions }) => {
    const glob = new Bun.Glob(path)
    return instructions.trim() !== "" && changedPaths.some((file) => glob.match(file))
      ? [`Rule for ${path}:\n${instructions.trim()}`]
      : []
  })
