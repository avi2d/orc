import { Effect, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export class ReviewInputError extends Schema.TaggedError<ReviewInputError>()("ReviewInputError", {
  reason: Schema.Literals(["git", "checkout", "range", "rules"]),
  message: Schema.String
}) {}

export type GitReader = (args: ReadonlyArray<string>, exitCodes?: ReadonlyArray<number>) => Effect.Effect<string, ReviewInputError, ChildProcessSpawner.ChildProcessSpawner>

export const reviewGit = (repo: string): GitReader =>
  Effect.fnUntraced(function*(args: ReadonlyArray<string>, exitCodes: ReadonlyArray<number> = [0]) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const command = ChildProcess.make("git", [
      "--no-pager", "--no-replace-objects", "--no-optional-locks", "-c", "core.fsmonitor=false", ...args
    ], {
      cwd: repo,
      env: { PATH: Bun.env.PATH ?? "", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", LC_ALL: "C" },
      extendEnv: false
    })
    const result = yield* Effect.scoped(Effect.gen(function*() {
      const child = yield* spawner.spawn(command)
      return yield* Effect.all({
        stdout: child.stdout.pipe(Stream.decodeText(), Stream.mkString),
        stderr: child.stderr.pipe(Stream.decodeText(), Stream.mkString),
        exitCode: child.exitCode
      }, { concurrency: "unbounded" })
    })).pipe(Effect.mapError((cause) => new ReviewInputError({ reason: "git", message: cause.message })))
    if (!exitCodes.includes(result.exitCode)) {
      return yield* new ReviewInputError({ reason: "git", message: `git ${args.find((arg) => !arg.startsWith("-"))}: ${result.stderr.trim()}` })
    }
    return result.stdout
  })
