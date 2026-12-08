import { Effect, FileSystem, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { root } from "./run-steps"

class CommandError extends Schema.TaggedError<CommandError>()("CommandError", {
  message: Schema.String
}) {}

const commandResult = Effect.fnUntraced(function*(program: string, args: ReadonlyArray<string>, cwd: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const child = yield* spawner.spawn(ChildProcess.make(program, args, { cwd, stdin: "ignore", forceKillAfter: "2 seconds" }))
  const [stdout, stderr, code] = yield* Effect.all([
    child.stdout.pipe(Stream.decodeText(), Stream.mkString),
    child.stderr.pipe(Stream.decodeText(), Stream.mkString),
    child.exitCode
  ], { concurrency: "unbounded" })
  return { stdout, stderr, code }
}, Effect.scoped)

export const command = Effect.fnUntraced(function*(program: string, args: ReadonlyArray<string>, cwd: string) {
  const failed = (reason: string) => new CommandError({ message: "Cannot run " + program + " " + args[0] + ": " + reason.trim() })
  const result = yield* commandResult(program, args, cwd).pipe(Effect.mapError((cause) => failed(cause.message)))
  return result.code === 0 ? result.stdout : yield* failed(result.stderr)
})

export const git = (args: ReadonlyArray<string>): ReturnType<typeof command> => command("git", args, root)

export const workingFiles = Effect.fnUntraced(function*(pattern: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const listed = yield* git(["ls-files", "-z", "--deduplicate", "--cached", "--others", "--exclude-standard", "--", pattern])
  return yield* Effect.filter(listed.split("\0").filter(Boolean), (file) => fs.exists(path.join(root, file)))
})
