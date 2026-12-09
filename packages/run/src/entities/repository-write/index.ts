import { Effect, Result } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { type AdapterRequestV1, type AdapterResponseV1, decodeAdapterRequest } from "../../shared/dispatch-contract/index"
import { decodeCheckedProposal, decodePublish, decodeTarget, GitHubTarget, type Outcome, rejectedReason, type RepositoryWriteError } from "./contract"
import { githubRepository, type GitHub, type GitHubWriteTools } from "./github"
import { publish } from "./publish"
import { changeProposal, mergeFiles } from "./proposal"

type Request = typeof AdapterRequestV1.Type
type Response = typeof AdapterResponseV1.Type

const execute = Effect.fnUntraced(function*(backend: GitHub, command: Request["commands"][number]): Effect.fn.Return<Outcome, RepositoryWriteError, ChildProcessSpawner.ChildProcessSpawner> {
  if (command.kind !== "execute") return { status: "unsupported", reason: "Not a repository write command" }
  if (command.operation === "publish") {
    const input = yield* Effect.result(decodePublish(command.input))
    if (Result.isFailure(input)) return { status: "rejected", reason: "Invalid publication input" }
    return yield* publish(backend, input.success)
  }
  if (command.operation === "update-branch" || command.operation === "merge") {
    const input = yield* Effect.result(decodeCheckedProposal(command.input))
    if (Result.isFailure(input)) return { status: "rejected", reason: "Invalid checked proposal input" }
    return yield* changeProposal(backend, command.operation, input.success)
  }
  return { status: "unsupported", reason: "Not a repository write command" }
}, Effect.catchTag("RepositoryWriteError", (error) => Effect.succeed({ status: "unknown" as const, reason: error.detail })))

const observe = Effect.fnUntraced(function*(backend: GitHub, query: Request["queries"][number]): Effect.fn.Return<Response["observations"][number], never, ChildProcessSpawner.ChildProcessSpawner> {
  const reading = query.kind === "merge-files"
    ? yield* mergeFiles(backend, query.objectId).pipe(
      Effect.catchTag("RepositoryWriteError", (error) => Effect.succeed({ status: "unknown" as const, reason: error.detail }))
    )
    : { status: "unsupported" as const, reason: "Not a repository write observation" }
  return { schema: "orc.observation.v1", ...query, reading }
})

export { GitHubTarget, rejectedReason }
export type { GitHubWriteTools }
export { decodeMergeFiles } from "./proposal"

export const runGitHubWriteAdapter = Effect.fnUntraced(function*(target: GitHubTarget, tools: GitHubWriteTools, message: unknown) {
  const request = yield* decodeAdapterRequest(message)
  const backend = githubRepository(yield* decodeTarget(target), tools)
  const observations = yield* Effect.forEach(request.queries, (query) => observe(backend, query))
  const results = yield* Effect.forEach(request.commands, (command) =>
    execute(backend, command).pipe(Effect.map((outcome) => ({ key: command.key, outcome }))))
  return { schema: "orc.adapter.response.v1", observations, results } satisfies Response
})
