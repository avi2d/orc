import { BunServices } from "@effect/platform-bun"
import { Effect, FileSystem, Path, Redacted, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { homedir, tmpdir } from "node:os"
import { isAbsolute, relative, sep } from "node:path"
import { parseArgs } from "node:util"
import { type ReviewAgentInstall, runReviewAgent } from "./entities/review-agent/index"
import { loadReviewInput } from "./entities/review-input/index"
import { type AgentRunner, reviewChange } from "./features/review-change/index"
import { ReviewFinding, ReviewInputV1, type ReviewResultV1 } from "./shared/review-contract/index"

const severities = ReviewFinding.fields.severity.literals
const failOn = Schema.Literals(["none", ...severities])
const configFields = {
  reviewers: Schema.optional(ReviewInputV1.fields.reviewers),
  failOn: Schema.optional(failOn)
}
const ProjectConfig = Schema.Struct(configFields)
const UserConfig = Schema.Struct({
  ...configFields,
  nono: Schema.optional(Schema.NonEmptyString),
  pi: Schema.optional(Schema.NonEmptyString),
  piEntry: Schema.optional(Schema.NonEmptyString),
  rg: Schema.optional(Schema.NonEmptyString),
  fd: Schema.optional(Schema.NonEmptyString),
  runtimeReadDirs: Schema.optional(Schema.Array(Schema.NonEmptyString)),
  models: Schema.optional(Schema.NonEmptyString)
})

const usage = `Usage: orc-review run [options]

Review a clean Git checkout. Print one review-result.v1 JSON object to stdout.
Exit codes: 0 Completed, 1 Completed with findings at or above --fail-on,
            2 Incomplete, 3 Blocked, 4 Failed.

  --repo <path>          Review copy (default: current directory)
  --base <ref>           Target ref (default: origin/HEAD)
  --head <ref>           Review ref (default: HEAD; must be checked out)
  --intent <text>        Why the change was made
  --writer-model <id>    Use the matching reviewer panel and resolve 'author'
  --model <id>           Use one reviewer instead of the configured panel
  --fail-on <severity>   ${["none", ...severities].join(" | ")} (default: none)
  --out <path>           Also save the JSON to a new file outside the copy
  --nono, --pi, --rg, --fd <path>  Override runtime tools found on PATH
  --pi-entry <path>      Run this Pi JS entry with the runtime given by --pi
  --runtime-read-dir <path>       Add sandbox runtime read access (repeatable)
  --models <path>        Use this outside-copy Pi models.json (may reference ORC_REVIEW_PI_API_KEY)

Settings, highest precedence first: flags, .orc-review.json at the target
commit (reviewers and failOn), ~/.config/orc-review/config.json, defaults.
The user config may also set nono, pi, piEntry, rg, fd, runtimeReadDirs and models.
Without a configured panel or --model, use the writer model if supplied.
`

const flags = (args: ReadonlyArray<string>) => parseArgs({
  args,
  options: {
    repo: { type: "string" }, base: { type: "string" }, head: { type: "string" },
    intent: { type: "string" }, "writer-model": { type: "string" }, model: { type: "string" },
    "fail-on": { type: "string" }, out: { type: "string" },
    nono: { type: "string" }, pi: { type: "string" }, "pi-entry": { type: "string" },
    rg: { type: "string" }, fd: { type: "string" }, "runtime-read-dir": { type: "string", multiple: true },
    models: { type: "string" }
  }
}).values

type Flags = ReturnType<typeof flags>

class ReviewCliError extends Schema.TaggedError<ReviewCliError>()("ReviewCliError", {
  message: Schema.String
}) {}

const asCliError = Effect.mapError((error: { readonly message: string }) => new ReviewCliError({ message: error.message }))

const git = Effect.fnUntraced(function*(copy: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const command = ChildProcess.make("git", ["--no-replace-objects", ...args], {
    cwd: copy,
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
  })).pipe(asCliError)
  if (result.exitCode !== 0) return yield* new ReviewCliError({ message: `git ${args[0]}: ${result.stderr.trim()}` })
  return result.stdout
})

const decodeProject = Schema.decodeUnknownEffect(Schema.fromJsonString(ProjectConfig))
const decodeUser = Schema.decodeUnknownEffect(Schema.fromJsonString(UserConfig))
const decodeFailOn = Schema.decodeUnknownEffect(failOn)
const decodeInput = Schema.decodeUnknownEffect(ReviewInputV1)
const strictConfig = { onExcessProperty: "error" } as const

const projectConfig = Effect.fnUntraced(function*(copy: string, base: string) {
  const file = ".orc-review.json"
  const entry = (yield* git(copy, ["ls-tree", "--format=%(objectmode) %(objectname)", base, "--", file])).trim()
  if (entry === "") return {} satisfies typeof ProjectConfig.Type
  const [mode, oid] = entry.split(" ")
  if ((mode !== "100644" && mode !== "100755") || !oid) {
    return yield* new ReviewCliError({ message: `${file} at ${base} must be a regular file.` })
  }
  return yield* decodeProject(yield* git(copy, ["cat-file", "blob", oid]), strictConfig).pipe(asCliError)
})

const userConfig = Effect.fnUntraced(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const text = yield* fs.readFileString(path.join(homedir(), ".config/orc-review/config.json")).pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed("{}")),
    asCliError
  )
  return yield* decodeUser(text, strictConfig).pipe(asCliError)
})

const inside = (copy: string, path: string): boolean => {
  const fromCopy = relative(copy, path)
  return fromCopy === "" || (fromCopy !== ".." && !fromCopy.startsWith(".." + sep) && !isAbsolute(fromCopy))
}

const outputPath = Effect.fnUntraced(function*(copy: string, target: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.realPath((yield* git(copy, ["rev-parse", "--show-toplevel"])).trim()).pipe(asCliError)
  const file = path.resolve(target)
  const destination = path.join(yield* fs.realPath(path.dirname(file)).pipe(asCliError), path.basename(file))
  if ([copy, root].some((tree) => inside(tree, file) || inside(tree, destination))) {
    return yield* new ReviewCliError({ message: "--out must not write into the review copy." })
  }
  const exists = yield* fs.lstat(destination).pipe(
    Effect.as(true),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
    asCliError
  )
  if (exists) return yield* new ReviewCliError({ message: "--out needs a new file: " + destination })
  return destination
})

const agent = (copy: string, options: Flags, user: typeof UserConfig.Type): AgentRunner => {
  const nono = options.nono ?? user.nono ?? Bun.which("nono")
  const pi = options.pi ?? user.pi ?? Bun.which("pi")
  const rg = options.rg ?? user.rg ?? Bun.which("rg")
  const fd = options.fd ?? user.fd ?? Bun.which("fd") ?? Bun.which("fdfind")
  const piEntry = options["pi-entry"] ?? user.piEntry
  const modelPath = options.models ?? user.models
  const key = Bun.env.ORC_REVIEW_PI_API_KEY
  return ({ reviewer, prompt }) => {
    if (nono === null || pi === null || rg === null || fd === null) {
      return Effect.succeed({ kind: "no-room", message: "Install nono, Pi, rg and fd (or fdfind), or pass their paths." } as const)
    }
    const install: ReviewAgentInstall = {
      nono, pi, rg, fd, ...(piEntry === undefined ? {} : { piEntry }),
      runtimeReadDirs: options["runtime-read-dir"] ?? user.runtimeReadDirs ?? []
    }
    return Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const models = modelPath === undefined ? undefined : yield* fs.realPath(modelPath)
      if (models !== undefined && inside(copy, models)) {
        return { kind: "no-room", message: "Pi models.json must be outside the review copy." } as const
      }
      const reply = yield* runReviewAgent(install, {
        copy, scratchParent: tmpdir(), model: reviewer.model, prompt, timeout: "5 minutes",
        ...(models === undefined ? {} : { modelsJson: yield* fs.readFileString(models) }),
        ...(key === undefined ? {} : { apiKey: Redacted.make(key) })
      })
      if (reply.exitCode === 0) return { kind: "reply", text: reply.stdout, session: null } as const
      const stderr = key ? reply.stderr.replaceAll(key, "[redacted]") : reply.stderr
      return { kind: "agent", message: `Pi exited ${reply.exitCode}: ${stderr.trim()}` } as const
    }).pipe(
      Effect.catch((error) => Effect.succeed({ kind: "agent", message: error.message } as const)),
      Effect.provide(BunServices.layer)
    )
  }
}

const exitCodes = { Completed: 0, Incomplete: 2, Blocked: 3, Failed: 4 } as const

const run = Effect.fnUntraced(function*(copy: string, options: Flags) {
  const range = yield* loadReviewInput({ repo: copy, base: options.base ?? "origin/HEAD", head: options.head ?? "HEAD" }).pipe(asCliError)
  const user = yield* userConfig()
  const project = yield* projectConfig(copy, range.baseSha)
  const threshold = yield* decodeFailOn(options["fail-on"] ?? project.failOn ?? user.failOn ?? "none").pipe(asCliError)
  const input = yield* decodeInput({
    repo: copy, base: range.baseSha, mergeBase: range.mergeBaseSha, head: range.headSha,
    diff: range.diff, intent: options.intent ?? null, writerModel: options["writer-model"] ?? null,
    rules: range.rules.flatMap(({ path, instructions }) => {
      const glob = new Bun.Glob(path)
      return instructions.trim() !== "" && range.changedPaths.some((file) => glob.match(file))
        ? [`Rule for ${path}:\n${instructions.trim()}`]
        : []
    }),
    reviewers: options.model === undefined
      ? project.reviewers ?? user.reviewers ?? { default: [{ slot: "review", models: ["author"] }] }
      : { default: [{ slot: "review", models: [options.model] }] }
  }).pipe(asCliError)
  const result = yield* reviewChange(input, { roomOf: () => ({ kind: "room" }), runAgent: agent(copy, options, user) })
  const overThreshold = result.status === "Completed" && threshold !== "none" &&
    result.findings.some((finding) => severities.indexOf(finding.severity) <= severities.indexOf(threshold))
  return [result, overThreshold ? 1 : exitCodes[result.status]] as const
})

const failed = (error: ReviewCliError): readonly [ReviewResultV1, number] =>
  [{ version: "review-result.v1", status: "Failed", reason: { kind: "input", message: error.message } }, exitCodes.Failed]

const prepare = Effect.fnUntraced(function*(command: string | undefined, args: ReadonlyArray<string>) {
  if (command !== "run") return yield* new ReviewCliError({ message: "Expected orc-review run. Use --help for options." })
  const options = yield* Effect.try({
    try: () => flags(args),
    catch: (cause) => new ReviewCliError({ message: cause instanceof Error ? cause.message : String(cause) })
  })
  const fs = yield* FileSystem.FileSystem
  const copy = yield* fs.realPath(options.repo ?? process.cwd()).pipe(asCliError)
  const out = options.out === undefined ? undefined : yield* outputPath(copy, options.out)
  return { copy, options, out }
})

const main = (command: string | undefined, args: ReadonlyArray<string>) =>
  prepare(command, args).pipe(
    Effect.matchEffect({
      onFailure: (error) => Effect.succeed([...failed(error), undefined] as const),
      onSuccess: ({ copy, options, out }) => run(copy, options).pipe(
        Effect.catch((error) => Effect.succeed(failed(error))),
        Effect.map(([result, code]) => [result, code, out] as const)
      )
    })
  )

const program = Effect.fnUntraced(function*(command: string | undefined, args: ReadonlyArray<string>) {
  if (command === "--help" || (command === "run" && args.length === 1 && args[0] === "--help")) {
    process.stdout.write(usage)
    return
  }
  const [result, code, out] = yield* main(command, args)
  const json = JSON.stringify(result) + "\n"
  if (out !== undefined) {
    const fs = yield* FileSystem.FileSystem
    yield* fs.writeFileString(out, json, { flag: "wx", mode: 0o600 }).pipe(
      Effect.catch((error) => Effect.sync(() => process.stderr.write(`orc-review: cannot save --out: ${error.message}\n`)))
    )
  }
  process.stdout.write(json)
  process.exitCode = code
})

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  await Effect.runPromise(program(command, args).pipe(Effect.provide(BunServices.layer)))
}
