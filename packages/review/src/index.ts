import { BunServices } from "@effect/platform-bun"
import { Effect, Redacted, Schema } from "effect"
import { lstat, readFile, realpath, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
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

const flags = (args: Array<string>) => parseArgs({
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

const git = (copy: string, args: ReadonlyArray<string>): string => {
  const result = Bun.spawnSync(["git", "--no-replace-objects", ...args], {
    cwd: copy,
    env: { PATH: Bun.env.PATH ?? "", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", LC_ALL: "C" }
  })
  if (result.exitCode !== 0) throw new Error(`git ${args[0]}: ${result.stderr.toString().trim()}`)
  return result.stdout.toString()
}

const decodeProject = Schema.decodeUnknownSync(Schema.fromJsonString(ProjectConfig))
const decodeUser = Schema.decodeUnknownSync(Schema.fromJsonString(UserConfig))
const strictConfig = { onExcessProperty: "error" } as const

const projectConfig = (copy: string, base: string): typeof ProjectConfig.Type => {
  const file = ".orc-review.json"
  const entry = git(copy, ["ls-tree", "--format=%(objectmode) %(objectname)", base, "--", file]).trim()
  if (entry === "") return {}
  const [mode, oid] = entry.split(" ")
  if ((mode !== "100644" && mode !== "100755") || !oid) throw new Error(`${file} at ${base} must be a regular file.`)
  return decodeProject(git(copy, ["cat-file", "blob", oid]), strictConfig)
}

const missing = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "ENOENT"

const userConfig = async (): Promise<typeof UserConfig.Type> => {
  const text = await readFile(join(homedir(), ".config/orc-review/config.json"), "utf8").catch((error: unknown) => {
    if (!missing(error)) throw error
    return "{}"
  })
  return decodeUser(text, strictConfig)
}

const inside = (copy: string, path: string): boolean => {
  const fromCopy = relative(copy, path)
  return fromCopy === "" || (fromCopy !== ".." && !fromCopy.startsWith(".." + sep) && !isAbsolute(fromCopy))
}

const outputPath = async (copy: string, target: string): Promise<string> => {
  const root = await realpath(git(copy, ["rev-parse", "--show-toplevel"]).trim())
  const file = resolve(target)
  const destination = join(await realpath(dirname(file)), basename(file))
  if ([copy, root].some((tree) => inside(tree, file) || inside(tree, destination))) {
    throw new Error("--out must not write into the review copy.")
  }
  const existing = await lstat(destination).catch((error: unknown) => {
    if (!missing(error)) throw error
    return undefined
  })
  if (existing !== undefined) throw new Error("--out needs a new file: " + destination)
  return destination
}

const runEffect = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)))

const message = (error: unknown): string => error instanceof Error ? error.message : String(error)

const agent = (copy: string, options: Flags, user: typeof UserConfig.Type): AgentRunner => {
  const nono = options.nono ?? user.nono ?? Bun.which("nono")
  const pi = options.pi ?? user.pi ?? Bun.which("pi")
  const rg = options.rg ?? user.rg ?? Bun.which("rg")
  const fd = options.fd ?? user.fd ?? Bun.which("fd") ?? Bun.which("fdfind")
  const piEntry = options["pi-entry"] ?? user.piEntry
  const modelPath = options.models ?? user.models
  const key = Bun.env.ORC_REVIEW_PI_API_KEY
  return ({ reviewer, prompt }) => Effect.promise(async () => {
    if (nono === null || pi === null || rg === null || fd === null) {
      return { kind: "no-room", message: "Install nono, Pi, rg and fd (or fdfind), or pass their paths." }
    }
    const install: ReviewAgentInstall = {
      nono, pi, rg, fd, ...(piEntry === undefined ? {} : { piEntry }),
      runtimeReadDirs: options["runtime-read-dir"] ?? user.runtimeReadDirs ?? []
    }
    try {
      const models = modelPath === undefined ? undefined : await realpath(modelPath)
      if (models !== undefined && inside(copy, models)) return { kind: "no-room", message: "Pi models.json must be outside the review copy." }
      const reply = await runEffect(runReviewAgent(install, {
        copy, scratchParent: tmpdir(), model: reviewer.model, prompt, timeout: "5 minutes",
        ...(models === undefined ? {} : { modelsJson: await readFile(models, "utf8") }),
        ...(key === undefined ? {} : { apiKey: Redacted.make(key) })
      }))
      if (reply.exitCode === 0) return { kind: "reply", text: reply.stdout, session: null }
      const stderr = key ? reply.stderr.replaceAll(key, "[redacted]") : reply.stderr
      return { kind: "agent", message: `Pi exited ${reply.exitCode}: ${stderr.trim()}` }
    } catch (error) {
      return { kind: "agent", message: message(error) }
    }
  })
}

const exitCodes = { Completed: 0, Incomplete: 2, Blocked: 3, Failed: 4 } as const

const run = async (copy: string, options: Flags): Promise<[ReviewResultV1, number]> => {
  const range = await runEffect(loadReviewInput({ repo: copy, base: options.base ?? "origin/HEAD", head: options.head ?? "HEAD" }))
  const user = await userConfig()
  const project = projectConfig(copy, range.baseSha)
  const threshold = Schema.decodeUnknownSync(failOn)(options["fail-on"] ?? project.failOn ?? user.failOn ?? "none")
  const input = Schema.decodeUnknownSync(ReviewInputV1)({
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
  })
  const result = await runEffect(reviewChange(input, { roomOf: () => ({ kind: "room" }), runAgent: agent(copy, options, user) }))
  const overThreshold = result.status === "Completed" && threshold !== "none" &&
    result.findings.some((finding) => severities.indexOf(finding.severity) <= severities.indexOf(threshold))
  return [result, overThreshold ? 1 : exitCodes[result.status]]
}

const main = async (command: string | undefined, args: Array<string>): Promise<[ReviewResultV1, number, string | undefined]> => {
  let out: string | undefined
  try {
    if (command !== "run") throw new Error("Expected orc-review run. Use --help for options.")
    const options = flags(args)
    const copy = await realpath(options.repo ?? process.cwd())
    out = options.out === undefined ? undefined : await outputPath(copy, options.out)
    return [...await run(copy, options), out]
  } catch (error) {
    return [{ version: "review-result.v1", status: "Failed", reason: { kind: "input", message: message(error) } }, exitCodes.Failed, out]
  }
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  if (command === "--help" || (command === "run" && args.length === 1 && args[0] === "--help")) {
    process.stdout.write(usage)
  } else {
    const [result, code, out] = await main(command, args)
    const json = JSON.stringify(result) + "\n"
    if (out !== undefined) {
      await writeFile(out, json, { flag: "wx", mode: 0o600 }).catch((error: unknown) => {
        process.stderr.write(`orc-review: cannot save --out: ${message(error)}\n`)
      })
    }
    process.stdout.write(json)
    process.exitCode = code
  }
}
