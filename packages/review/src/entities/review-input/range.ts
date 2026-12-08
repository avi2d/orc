import { Effect } from "effect"
import { type GitReader, ReviewInputError } from "./git"

interface ReviewRange {
  readonly baseSha: string
  readonly mergeBaseSha: string
  readonly headSha: string
}

const commitSha = (git: GitReader, ref: string) =>
  git(["rev-parse", "--verify", "--end-of-options", ref + "^{commit}"]).pipe(Effect.map((sha) => sha.trim()))

export const resolveRange = Effect.fnUntraced(function*(git: GitReader, base: string, head: string) {
  const baseSha = yield* commitSha(git, base)
  const headSha = yield* commitSha(git, head)
  const output = yield* git(["merge-base", "--all", baseSha, headSha], [0, 1])
  const [mergeBaseSha, ...others] = output.trim().split("\n")
  if (!mergeBaseSha || others.length > 0) {
    return yield* new ReviewInputError({ reason: "range", message: "The base and head must have one merge base." })
  }
  return { baseSha, mergeBaseSha, headSha } satisfies ReviewRange
})

export const requireReviewCheckout = Effect.fnUntraced(function*(git: GitReader, headSha: string) {
  const checkout = yield* git(["rev-parse", "--is-inside-work-tree", "--show-prefix"])
  if (checkout !== "true\n\n") {
    return yield* new ReviewInputError({ reason: "checkout", message: "Review needs the root of a Git working tree." })
  }
  const checkoutSha = yield* commitSha(git, "HEAD")
  if (checkoutSha !== headSha) {
    return yield* new ReviewInputError({
      reason: "checkout",
      message: `The checkout is at ${checkoutSha}. Review needs ${headSha}.`
    })
  }
  const changes = yield* git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none"])
  if (changes !== "") {
    return yield* new ReviewInputError({ reason: "checkout", message: "Review needs a clean working tree and index." })
  }
})

export const readReviewDiff = Effect.fnUntraced(function*(git: GitReader, range: ReviewRange) {
  const ends = [range.mergeBaseSha, range.headSha, "--"]
  const diffArgs = ["--attr-source=" + range.baseSha, "diff", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=none"]
  const paths = yield* git([...diffArgs, "--name-only", "-z", ...ends])
  const diff = yield* git([...diffArgs, "--patch", ...ends])
  return { changedPaths: paths.split("\0").filter(Boolean), diff }
})
