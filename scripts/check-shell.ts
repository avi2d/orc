import { Config, Effect, FileSystem } from "effect"
import { workingFiles } from "./check-git"
import { root, runPlannedStepsAndExit } from "./run-steps"

const plan = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const files = yield* workingFiles("*.sh")
  return yield* Effect.forEach(files, (file) => fs.readFileString(root + file).pipe(
    Effect.map((source) => {
      const shebang = source.split("\n", 1)[0]?.trimEnd()
      return { command: [shebang === "#!/bin/sh" ? "sh" : "bash", "-n", "--", file] }
    })
  ))
}).pipe(Effect.orDie)

if (import.meta.main) {
  runPlannedStepsAndExit(Config.String("OS").pipe(
    Config.withDefault(""),
    Effect.orDie,
    Effect.flatMap((os) => os === "Windows_NT" ? Effect.succeed([]) : plan)
  ))
}
