import { type Cause, Duration, Effect, Schema } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { capture, type RunnerError } from "../../shared/process/index"
import { Sha } from "./api"

class GitRefError extends Schema.TaggedError<GitRefError>()("GitRefError", {}) {}

const decodeSha = Schema.decodeUnknownEffect(Sha)
const gitTimeout = Duration.seconds(30)

type Remote<A, E = never> =
  Effect.Effect<A, E | GitRefError | RunnerError | Cause.TimeoutError, ChildProcessSpawner.ChildProcessSpawner>

export type Git = {
  readonly read: (ref: string) => Remote<string | null, Schema.SchemaError>
  readonly create: (ref: string, sha: string) => Remote<void>
}

export const makeGit = (checkout: string, project: URL): Git => {
  const remote = project.href + ".git"
  const git = (args: ReadonlyArray<string>) =>
    capture(["git", "-C", checkout, "-c", "http.followRedirects=false", ...args], null, {
      GIT_TERMINAL_PROMPT: "0"
    }).pipe(Effect.timeout(gitTimeout))

  return {
    read: Effect.fnUntraced(function*(ref: string) {
      const reply = yield* git(["ls-remote", "--exit-code", "--refs", "--", remote, ref])
      if (reply.exitCode === 2) return null
      const [sha, foundRef] = reply.stdout.trimEnd().split("\t", 2)
      if (reply.exitCode !== 0 || foundRef !== ref) return yield* new GitRefError()
      return yield* decodeSha(sha)
    }),
    create: (ref: string, sha: string) => git([
      "push", "--no-follow-tags", "--recurse-submodules=no",
      "--force-with-lease=" + ref + ":", "--", remote, sha + ":" + ref
    ]).pipe(Effect.flatMap((reply) => reply.exitCode === 0 ? Effect.void : Effect.fail(new GitRefError())))
  }
}
