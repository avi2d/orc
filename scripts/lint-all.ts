import { Effect } from "effect"
import { git } from "./check-git"
import { checkRange } from "./check-scope"
import { runPlannedStepsAndExit } from "./run-steps"

const steps = Effect.gen(function*() {
  const files = yield* git(["ls-files", "--", "*.ts", "*.tsx", "*.astro"])
  if (files.trim() === "") return yield* Effect.die("The lint checkout contains no tracked source")
  const range = yield* checkRange
  return [
    { command: ["bun", "x", "--no-install", "checks-secrets", ...range] },
    { command: ["bun", "scripts/lint-repo.ts"] },
    { command: ["bun", "scripts/check-shell.ts"] },
    { command: ["oxlint"] },
    { command: ["bun", "scripts/check-static.ts"] }
  ]
}).pipe(Effect.orDie)

runPlannedStepsAndExit(steps)
