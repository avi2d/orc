import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Config, Console, Effect, FileSystem, Path, Schema } from "effect"
import { commandResult } from "./check-git"
import { packRulesAt } from "./private-pack"
import { pinnedGitleaks } from "./pinned-gitleaks"

class ScanError extends Schema.TaggedError<ScanError>()("ScanError", {
  message: Schema.String
}) {}

const Finding = Schema.Struct({
  File: Schema.String,
  StartLine: Schema.Int,
  RuleID: Schema.String,
  Commit: Schema.String
})

const decodeFindings = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Finding)))

export const withScanner = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const scratch = yield* fs.makeTempDirectoryScoped({ prefix: "orc-private-" })
  yield* fs.chmod(scratch, 0o700)
  const empty = path.join(scratch, "empty")
  yield* fs.makeDirectory(empty)
  const config = path.join(scratch, "gitleaks.toml")
  const policy = yield* fs.readFileString(path.join(import.meta.dir, "private-gitleaks.toml"))
  const pack = yield* Config.String("CHECKS_SECRETS_PACK")
  const rules = yield* packRulesAt(pack)
  yield* fs.writeFileString(config, policy + "\n" + rules + "\n", { mode: 0o600 })
  const binary = yield* pinnedGitleaks(scratch)
  return { scratch, config, empty, binary }
})

type Scanner = Effect.Success<typeof withScanner>
type Source =
  | { readonly kind: "git"; readonly gitDir: string; readonly logOptions: string }
  | { readonly kind: "dir"; readonly dir: string }

export const scan = Effect.fnUntraced(function*(scanner: Scanner, source: Source) {
  const args = source.kind === "git" ? ["git", source.gitDir, "--log-opts", source.logOptions] : ["dir", source.dir]
  const failure = new ScanError({ message: "Gitleaks could not complete the private scan" })
  // Gitleaks can exit zero after a Git error and uses the same nonzero code for a match and a fatal error.
  const result = yield* commandResult(scanner.binary, [
    ...args, "--config", scanner.config, "--gitleaks-ignore-path", scanner.empty,
    "--ignore-gitleaks-allow", "--redact=100", "--no-banner", "--no-color", "--log-level", "error",
    "--exit-code", "0", "--report-format", "json", "--report-path", "-"
  ], scanner.empty).pipe(Effect.mapError(() => failure))
  if (result.code !== 0 || result.stderr.trim() !== "") return yield* failure
  return yield* decodeFindings(result.stdout).pipe(Effect.mapError(() => failure))
})

export function finishScan<E extends { readonly message: string }>(label: string, program: Effect.Effect<boolean, E, BunServices.BunServices>): void {
  BunRuntime.runMain(program.pipe(
    Effect.catch((failure) => Console.error(label + ": " + failure.message).pipe(Effect.as(false))),
    Effect.tap((passed) => Effect.sync(() => {
      if (!passed) process.exitCode = 1
    })),
    Effect.provide(BunServices.layer)
  ))
}
