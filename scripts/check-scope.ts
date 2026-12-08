import { Config, Effect, Option } from "effect"
import { git } from "./check-git"

const checkBase = Effect.gen(function*() {
  const base = process.argv.at(2)
  if (base !== undefined) return { base, head: process.argv.at(3) ?? "HEAD" }
  const ciBase = yield* Config.option(Config.NonEmptyString("BASE_SHA"))
  if (Option.isSome(ciBase) && !/^0+$/.test(ciBase.value)) return { base: ciBase.value, head: "HEAD" }
  const upstream = yield* git(["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]).pipe(
    Effect.map((ref) => ref.trim()),
    Effect.catchTag("CommandError", () => Effect.succeed("refs/remotes/origin/main"))
  )
  const revisions = yield* git(["for-each-ref", "--format=%(refname)", "refs/remotes/origin"])
  return { base: revisions.split("\n").includes(upstream) ? upstream : "HEAD^", head: "HEAD" }
})

const commitOf = (ref: string): ReturnType<typeof git> =>
  git(["rev-parse", "--verify", "--end-of-options", ref + "^{commit}"]).pipe(Effect.map((sha) => sha.trim()))

export const checkRange = Effect.gen(function*() {
  const { base, head } = yield* checkBase
  const tip = yield* commitOf(head)
  if (tip !== (yield* commitOf("HEAD"))) return yield* Effect.die("The code suite checks the current HEAD")
  const baseCommit = yield* commitOf(base)
  const mergeBase = (yield* git(["merge-base", "--all", baseCommit, tip])).trim()
  if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(mergeBase)) return yield* Effect.die("The change has no unique merge base")
  return mergeBase === tip ? [tip] as const : [mergeBase, tip] as const
})
