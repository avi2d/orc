import { Effect } from "effect"
import { workingFiles } from "./check-git"
import { checkRange } from "./check-scope"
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
  const range = yield* checkRange
  const sources = (yield* Effect.forEach(["*.ts", "*.tsx", "*.cts", "*.mts"], workingFiles)).flat()
  return [
    { command: ["bunx", "--no-install", "mantis", "lint", "--base", range.length === 1 ? "HEAD^" : range[0]] },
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
