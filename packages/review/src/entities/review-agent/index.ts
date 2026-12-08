import { type Duration, Effect, FileSystem, Path, Redacted, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { reviewProfile } from "./profile"

export interface ReviewAgentInstall {
  readonly nono: string
  readonly pi: string
  readonly piEntry?: string
  // Pi's grep and find tools run these by name from PATH: ripgrep must be named rg, fd must be named fd or fdfind.
  readonly rg: string
  readonly fd: string
  readonly runtimeReadDirs: ReadonlyArray<string>
}

export interface ReviewAgentRequest {
  readonly copy: string
  readonly scratchParent: string
  readonly model: string
  readonly prompt: string
  readonly timeout: Duration.Input
  // Machine-owned Pi model config, never taken from the review copy. It can reference $ORC_REVIEW_PI_API_KEY.
  readonly modelsJson?: string
  readonly apiKey?: Redacted.Redacted<string>
}

export class ReviewAgentPathError extends Schema.TaggedError<ReviewAgentPathError>()("ReviewAgentPathError", {
  message: Schema.String
}) {}

const inside = (path: Path.Path, parent: string, child: string): boolean =>
  child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep)

const isLiteral = (value: string): boolean =>
  !["*", "?", "[", "]", "$"].some((character) => value.includes(character))

const literalPath = Effect.fnUntraced(function*(candidate: string) {
  const path = yield* Path.Path
  const fs = yield* FileSystem.FileSystem
  if (!path.isAbsolute(candidate)) {
    return yield* new ReviewAgentPathError({ message: "Review agent paths must be absolute: " + candidate })
  }
  const real = yield* fs.realPath(candidate)
  if (!isLiteral(real)) {
    return yield* new ReviewAgentPathError({ message: "Review agent paths must not contain sandbox pattern characters: " + real })
  }
  return real
})

const searchToolDir = Effect.fnUntraced(function*(tool: string, names: ReadonlyArray<string>, candidate: string) {
  const path = yield* Path.Path
  const real = yield* literalPath(candidate).pipe(
    Effect.catchReason("PlatformError", "NotFound", () =>
      Effect.fail(new ReviewAgentPathError({ message: "Review agent cannot start without " + tool + ", which is not found at " + candidate })))
  )
  if (!names.includes(path.basename(real))) {
    return yield* new ReviewAgentPathError({ message: "Review agent needs " + tool + " named " + names.join(" or ") + ", not " + real })
  }
  const dir = path.dirname(real)
  if (dir.includes(":")) {
    return yield* new ReviewAgentPathError({ message: "Review agent cannot put " + tool + " on PATH from a folder whose name holds a colon: " + dir })
  }
  return dir
})

const launchPaths = Effect.fnUntraced(function*(install: ReviewAgentInstall, request: ReviewAgentRequest) {
  const path = yield* Path.Path
  const [copy, scratchParent, nono, pi, piEntry, rgDir, fdDir, runtimeDirs] = yield* Effect.all([
    literalPath(request.copy),
    literalPath(request.scratchParent),
    literalPath(install.nono),
    literalPath(install.pi),
    install.piEntry === undefined ? Effect.succeed(null) : literalPath(install.piEntry),
    searchToolDir("ripgrep", ["rg"], install.rg),
    searchToolDir("fd", ["fd", "fdfind"], install.fd),
    Effect.forEach(install.runtimeReadDirs, literalPath)
  ])
  const piCommand = piEntry === null ? [pi] : [pi, piEntry]
  const toolDirs = [...new Set([rgDir, fdDir])]
  for (const outside of [scratchParent, nono, ...piCommand, ...toolDirs, ...runtimeDirs]) {
    if (inside(path, copy, outside)) {
      return yield* new ReviewAgentPathError({ message: "Review agent runtime and scratch must be outside the review copy: " + outside })
    }
  }
  return { copy, scratchParent, nono, piCommand, toolDirs, runtimeDirs }
})

const openAgent = Effect.fnUntraced(function*(install: ReviewAgentInstall, request: ReviewAgentRequest) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const roots = yield* launchPaths(install, request)
  const home = yield* fs.makeTempDirectoryScoped({ directory: roots.scratchParent, prefix: "orc-review-" })
  // Keep the profile and prompt outside the writable grant and the grant outside nono's own state roots.
  const state = path.join(home, "state")
  const profile = path.join(home, "profile.json")
  const prompt = path.join(home, "prompt.txt")
  yield* fs.makeDirectory(state, { mode: 0o700 })
  yield* fs.writeFileString(prompt, request.prompt, { mode: 0o600 })
  if (request.modelsJson !== undefined) {
    yield* fs.writeFileString(path.join(state, "models.json"), request.modelsJson, { mode: 0o600 })
  }
  yield* fs.writeFileString(profile, JSON.stringify(reviewProfile(roots.copy, state, [...roots.toolDirs, ...roots.runtimeDirs], [...roots.piCommand, prompt])), { mode: 0o600 })

  return ChildProcess.make(roots.nono, [
    "wrap", "--silent", "--profile", profile, "--",
    ...roots.piCommand,
    "--agent-dir", state, "--model", request.model,
    "--print", "--no-session", "--offline", "--no-approve",
    "--no-extensions", "--no-mcp", "--no-skills", "--no-prompt-templates", "--no-themes", "--no-context-files",
    "--tools", "read,grep,find,ls",
    "--", "@" + prompt
  ], {
    cwd: roots.copy,
    env: {
      HOME: home,
      TMPDIR: state,
      PATH: [...roots.toolDirs, "/usr/bin", "/bin"].join(":"),
      ...(request.apiKey === undefined ? {} : { ORC_REVIEW_PI_API_KEY: Redacted.value(request.apiKey) })
    },
    extendEnv: false,
    stdin: "ignore",
    forceKillAfter: "1 second"
  })
})

export const runReviewAgent = (install: ReviewAgentInstall, request: ReviewAgentRequest) =>
  Effect.scoped(Effect.gen(function*() {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const command = yield* openAgent(install, request)
    const handle = yield* spawner.spawn(command)
    const [stdout, stderr, code] = yield* Effect.all([
      handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
      handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
      handle.exitCode
    ], { concurrency: "unbounded" })
    const exitCode: number = code
    return { stdout, stderr, exitCode }
  })).pipe(Effect.timeout(request.timeout))
