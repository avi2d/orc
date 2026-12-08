import { Effect } from "effect"
import { git, workingFiles } from "./check-git"
import { checkBase, commitOf } from "./check-scope"
import { runPlannedStepsAndExit } from "./run-steps"

const legacyPolicy = [
  "checks-lint-coverage",
  "checks-plain-steps",
  "checks-effect-scope",
  "checks-no-plain-js",
  "checks-no-mistakes-test",
  "checks-graphwalk",
  "checks-advisories"
]

const plan = Effect.gen(function*() {
  const { base, head } = yield* checkBase
  const tip = yield* commitOf(head)
  if (tip !== (yield* commitOf("HEAD"))) return yield* Effect.die("The code suite checks the current HEAD")
  const baseCommit = yield* commitOf(base)
  const mergeBase = (yield* git(["merge-base", "--all", baseCommit, tip])).trim()
  if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(mergeBase)) return yield* Effect.die("The change has no unique merge base")
  const range = mergeBase === tip ? [tip] : [mergeBase, tip]
  const sources = (yield* Effect.forEach(["*.ts", "*.tsx", "*.cts", "*.mts"], workingFiles)).flat()
  return [
    { command: ["bunx", "--no-install", "mantis", "lint", "--base", mergeBase === tip ? "HEAD^" : mergeBase] },
    { command: ["bunx", "--no-install", "knip", "--no-config-hints"] },
    { command: ["bunx", "--no-install", "depcruise", "--config", "dependency-cruiser.config.ts", ...sources] },
    ...legacyPolicy.map((gate) => ({
      command: ["bunx", "--no-install", gate, ...(gate === "checks-effect-scope" ? ["--check"] : gate === "checks-graphwalk" || gate === "checks-advisories" ? range : [])],
      ...(gate === "checks-advisories" ? { env: { ...process.env, CHECKS_ADVISORIES_DEFER_SCAN: "1" } } : {})
    })),
    { command: ["bunx", "--no-install", "checks-commit-identity", ...range] },
    { command: ["bunx", "--no-install", "checks-quarantine-clock", ...range] },
    { command: ["bunx", "--no-install", "checks-docs", ...range] }
  ]
}).pipe(Effect.orDie)

if (import.meta.main) runPlannedStepsAndExit(plan, [])
