import { Effect } from "effect"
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
  return [
    { command: ["bun", "x", "--no-install", "mantis", "lint", "--base", range.length === 1 ? "HEAD^" : range[0]] },
    { command: ["bun", "x", "--no-install", "knip", "--include", "dependencies,unlisted,binaries", "--exclude", "files,exports,types"] },
    ...legacyPolicy.map((gate) => ({
      command: ["bun", "x", "--no-install", gate, ...(gate === "checks-effect-scope" ? ["--check"] : gate === "checks-graphwalk" || gate === "checks-advisories" ? range : [])],
      ...(gate === "checks-advisories" ? { env: { ...process.env, CHECKS_ADVISORIES_DEFER_SCAN: "1" } } : {})
    })),
    { command: ["bun", "x", "--no-install", "checks-commit-identity", ...range] },
    { command: ["bun", "x", "--no-install", "checks-quarantine-clock", ...range] },
    { command: ["bun", "x", "--no-install", "checks-docs", ...range] }
  ]
}).pipe(Effect.orDie)

if (import.meta.main) runPlannedStepsAndExit(plan, [])
