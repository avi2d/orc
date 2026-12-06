import { Effect, Option, Schema } from "effect"
import { ChildProcess, type ChildProcessSpawner } from "effect/process"
import { collectOutput } from "../../shared/process/index"
import { hostGitSafetyEnv } from "../../shared/sandbox/index"
import { replaceValidationRecord } from "./validation"

export interface CommandReply {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number
}

export interface PullRequestOpener {
  readonly fetch: Effect.Effect<CommandReply>
  readonly push: Effect.Effect<CommandReply>
  readonly existing: Effect.Effect<CommandReply>
  readonly create: (title: string, bodyFile: string) => Effect.Effect<CommandReply>
  readonly readBody: (url: string) => Effect.Effect<CommandReply>
  readonly editBody: (url: string, bodyFile: string) => Effect.Effect<CommandReply>
}

export type DirectPrRecord =
  | { readonly status: "opened"; readonly prLink: string; readonly result: string; readonly started: string; readonly ended: string }
  | { readonly status: "failed"; readonly prLink: string | null; readonly result: string; readonly started: string; readonly ended: string }

export interface PullRequestHost {
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]
  readonly git: string
  readonly gh: string
  readonly pathEnv: string
  readonly worktreeDir: string
  readonly branch: string
}

const spawnIn = (host: PullRequestHost, binary: string, args: ReadonlyArray<string>): Effect.Effect<CommandReply> =>
  Effect.scoped(Effect.gen(function*() {
    const handle = yield* host.spawner.spawn(ChildProcess.make(binary, [...args], {
      cwd: host.worktreeDir,
      env: { ...hostGitSafetyEnv, PATH: host.git.slice(0, host.git.lastIndexOf("/")) + ":" + host.pathEnv },
      extendEnv: true
    }))
    return yield* collectOutput(handle)
  })).pipe(
    Effect.catch((cause) => Effect.succeed({ stdout: "", stderr: binary + " failed to run: " + String(cause), exitCode: -1 }))
  )

export const subprocessPullRequestOpener = (host: PullRequestHost): PullRequestOpener => ({
  fetch: spawnIn(host, host.git, ["fetch", "origin"]),
  push: spawnIn(host, host.git, ["push", "--set-upstream", "origin", host.branch]),
  existing: spawnIn(host, host.gh, ["pr", "list", "--head", host.branch, "--state", "open", "--json", "url", "--jq", ".[0].url // empty"]),
  create: (title, bodyFile) => spawnIn(host, host.gh, ["pr", "create", "--head", host.branch, "--title", title, "--body-file", bodyFile]),
  readBody: (url) => spawnIn(host, host.gh, ["pr", "view", url, "--json", "body"]),
  editBody: (url, bodyFile) => spawnIn(host, host.gh, ["pr", "edit", url, "--body-file", bodyFile])
})

const prUrlIn = (text: string): string | null => /https:\/\/\S+\/pull\/\d+/.exec(text)?.[0] ?? null

const firstLine = (reply: CommandReply): string =>
  (reply.stderr + "\n" + reply.stdout).split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "exit " + reply.exitCode.toString()

const decodeBody = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ body: Schema.String })))

interface PrPublication<E> {
  readonly authorBody: Effect.Effect<string>
  readonly validation: string
  readonly writeBody: (body: string) => Effect.Effect<string, E>
}

const refreshOpenPr = Effect.fnUntraced(function*<E>(opener: PullRequestOpener, url: string, publication: PrPublication<E>) {
  const live = yield* opener.readBody(url)
  if (live.exitCode !== 0) return "gh pr view failed: " + firstLine(live) + "."
  const decoded = decodeBody(live.stdout)
  if (Option.isNone(decoded)) return "gh pr view did not return a readable body."
  const current = decoded.value.body
  const refreshed = replaceValidationRecord(current, publication.validation)
  if (refreshed.kind === "invalid") return "The Orc Validation record is edited or ambiguous."
  if (refreshed.kind === "unowned" || refreshed.body === current) return null
  const file = yield* publication.writeBody(refreshed.body)
  const edited = yield* opener.editBody(url, file)
  return edited.exitCode === 0 ? null : "gh pr edit failed: " + firstLine(edited) + "."
})

export const openDirectPr = Effect.fnUntraced(function*<E>(opener: PullRequestOpener, branch: string, title: string, publication: PrPublication<E>) {
  const started = new Date().toISOString()
  const failed = (result: string, prLink: string | null = null): DirectPrRecord =>
    ({ status: "failed", prLink, result, started, ended: new Date().toISOString() })
  const opened = (result: string, prLink: string): DirectPrRecord =>
    ({ status: "opened", prLink, result, started, ended: new Date().toISOString() })
  const pushed = yield* opener.push
  if (pushed.exitCode !== 0) {
    return failed("git push of " + branch + " failed: " + firstLine(pushed) + ". No PR opens.")
  }
  const existing = yield* opener.existing
  const known = existing.exitCode === 0 ? prUrlIn(existing.stdout) : null
  if (known !== null) {
    const problem = yield* refreshOpenPr(opener, known, publication)
    return problem === null
      ? opened("orc pushed " + branch + " to the open PR " + known + ".", known)
      : failed("orc pushed " + branch + " but could not refresh " + known + ". " + problem, known)
  }
  const author = yield* publication.authorBody
  const bodyFile = yield* publication.writeBody(author + "\n\n" + publication.validation + "\n")
  const created = yield* opener.create(title, bodyFile)
  const link = created.exitCode === 0 ? prUrlIn(created.stdout) : null
  return link === null
    ? failed("gh pr create for " + branch + " failed: " + firstLine(created) + ". No PR opens.")
    : opened("orc pushed " + branch + " and opened " + link + ".", link)
})
