import { Effect } from "effect"
import { git } from "./check-git"
import { runPlannedStepsAndExit } from "./run-steps"

const steps = Effect.gen(function*() {
  const files = yield* git(["ls-files", "--", "*.ts", "*.tsx", "*.astro"])
  if (files.trim() === "") return yield* Effect.die("The lint checkout contains no tracked source")
  return [
    { command: ["bun", "scripts/check-private-commits.ts", ...process.argv.slice(2)] },
    { command: ["bun", "scripts/lint-repo.ts"] },
    { command: ["bun", "scripts/check-shell.ts"] },
    { command: ["oxlint"] },
    { command: ["bun", "scripts/check-static.ts"] }
  ]
}).pipe(Effect.orDie)

runPlannedStepsAndExit(steps)
