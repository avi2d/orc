import { Effect, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { collectOutput, decodeJson, type Captured } from "../../shared/process/index"
import { hostGitSafetyEnv } from "../../shared/sandbox/index"
import { CommitSha } from "../pull-request/index"
import { type GitHubTarget, RepositoryWriteError } from "./contract"

export interface GitHubWriteTools {
  readonly checkout: string
  readonly git: string
  readonly gh: string
}

const run = Effect.fnUntraced(function*(cwd: string, program: string, args: ReadonlyArray<string>, input: string | null) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const handle = yield* spawner.spawn(ChildProcess.make(program, args, {
    cwd,
    stdin: input === null ? "ignore" : Stream.fromIterable([new TextEncoder().encode(input)]),
    env: hostGitSafetyEnv,
    extendEnv: true
  }))
  return yield* collectOutput(handle)
}, Effect.scoped, Effect.mapError(() => new RepositoryWriteError({ detail: "Could not run repository command" })))

type Capture = Effect.Effect<Captured, RepositoryWriteError, ChildProcessSpawner.ChildProcessSpawner>

export const githubRepository = (target: GitHubTarget, tools: GitHubWriteTools): {
  readonly target: GitHubTarget
  readonly slug: string
  readonly pulls: string
  readonly remote: string
  readonly proposalId: (number: number) => string
  readonly proposalNumber: (id: string) => string | null
  readonly git: (args: ReadonlyArray<string>) => Capture
  readonly api: (args: ReadonlyArray<string>, input?: string | null) => Capture
  readonly compare: (base: string, head: string) => Capture
} => {
  const slug = target.owner + "/" + target.repo
  const repository = "repos/" + slug
  const web = "https://" + target.hostname + "/" + slug
  const pulls = repository + "/pulls"
  const api = (args: ReadonlyArray<string>, input: string | null = null) =>
    run(tools.checkout, tools.gh, ["api", "--hostname", target.hostname, ...args], input)

  return {
    target,
    slug,
    pulls,
    remote: web + ".git",
    proposalId: (number: number) => web + "/pull/" + String(number),
    proposalNumber: (id: string) => {
      const prefix = web + "/pull/"
      const number = id.slice(prefix.length)
      return id.startsWith(prefix) && /^[1-9][0-9]*$/.test(number) ? number : null
    },
    git: (args: ReadonlyArray<string>) => run(tools.checkout, tools.git, args, null),
    api,
    compare: (base: string, head: string) => api([repository + "/compare/" + base + "..." + head + "?per_page=1"])
  }
}

export type GitHub = ReturnType<typeof githubRepository>

const PullRef = Schema.Struct({
  sha: CommitSha,
  ref: Schema.NonEmptyString,
  repo: Schema.NullOr(Schema.Struct({ full_name: Schema.NonEmptyString }))
})
export const Pull = Schema.Struct({
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  state: Schema.Literals(["open", "closed"]),
  head: PullRef,
  base: PullRef
})
export const PullDetail = Schema.Struct({ ...Pull.fields, merged: Schema.Boolean })
export type Pull = typeof Pull.Type

const sameRepo = (github: GitHub, ref: typeof PullRef.Type): boolean =>
  ref.repo?.full_name.toLowerCase() === github.slug.toLowerCase()

export const hasTargetBase = (github: GitHub, pull: Pull): boolean =>
  sameRepo(github, pull.base) && pull.base.ref === github.target.base

export const hasSameRepoHead = (github: GitHub, pull: Pull): boolean => sameRepo(github, pull.head)

const ErrorBody = Schema.Struct({ message: Schema.String })

export const refusedWith = (reply: Captured, status: number, message: RegExp): Effect.Effect<boolean> =>
  reply.exitCode === 0 || !reply.stderr.includes("(HTTP " + String(status) + ")")
    ? Effect.succeed(false)
    : decodeJson(reply.stdout, ErrorBody, "GitHub error body").pipe(
      Effect.map((body) => message.test(body.message)),
      Effect.catchTag("RunnerError", () => Effect.succeed(false))
    )

export const fromReply = <S extends Schema.Top & { readonly DecodingServices: never }>(
  reply: Captured, schema: S, operation: string
): Effect.Effect<S["Type"], RepositoryWriteError> =>
  reply.exitCode === 0
    ? decodeJson(reply.stdout, schema, operation).pipe(
      Effect.mapError(() => new RepositoryWriteError({ detail: operation + " returned unreadable data" }))
    )
    : Effect.fail(new RepositoryWriteError({ detail: operation + " failed with exit " + String(reply.exitCode) }))
