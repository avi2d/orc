import { Effect, FileSystem, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

export const resolveProjectDir = (checkout: string): Effect.Effect<string, never, FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function*() {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const fs = yield* FileSystem.FileSystem
    const top = yield* Effect.scoped(
      Effect.gen(function*() {
        const handle = yield* spawner.spawn(ChildProcess.make("git", ["rev-parse", "--show-toplevel"], { cwd: checkout }))
        const [stdout, exitCode] = yield* Effect.all([
          handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
          handle.exitCode
        ], { concurrency: "unbounded" })
        return { stdout, exitCode }
      })
    ).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(null)))
    if (top === null || top.exitCode !== 0 || top.stdout.trim() === "") {
      return checkout
    }
    return yield* fs.realPath(top.stdout.trim()).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(top.stdout.trim())))
  })
