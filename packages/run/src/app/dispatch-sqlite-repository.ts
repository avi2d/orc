import { Effect } from "effect"
import { BacklogError } from "../entities/backlog/index"
import { decodeMergeFiles, GitHubTarget, rejectedReason, runGitHubWriteAdapter } from "../entities/repository-write/index"
import type { MergeRepository, RepositoryWrite } from "../features/merging-a-pr/index"
import { ConfigError, readJsonFileIfPresent } from "../shared/config/index"
import type { AdapterRequestV1 } from "../shared/dispatch-contract/index"
import { RunnerError } from "../shared/process/index"

type Request = typeof AdapterRequestV1.Type

export const sqliteRepository = (home: string, checkout: string, homeId: string, taskId: string): MergeRepository => {
  const file = home + "/dispatch-github.json"
  const exchange = (queries: Request["queries"], commands: Request["commands"]) => Effect.gen(function*() {
    const target = yield* readJsonFileIfPresent(file, GitHubTarget)
    if (target === null) return yield* new RunnerError({ detail: "Configure the GitHub merge target in " + file })
    return yield* runGitHubWriteAdapter(target, { checkout, git: "git", gh: "gh" }, JSON.stringify({ schema: "orc.adapter.request.v1", queries, commands } satisfies Request))
  }).pipe(Effect.mapError((error) => error instanceof RunnerError ? error : new RunnerError({
    detail: error instanceof ConfigError ? error.file + ": " + error.detail : String(error)
  })))

  return {
    changedFiles: (url, view) => Effect.gen(function*() {
      const reply = yield* exchange([{ kind: "merge-files", objectId: url }], [])
      const reading = reply.observations.at(0)?.reading
      const refuse = (reason: string) => new BacklogError({ detail: "Cannot verify changed files for " + url + ": " + reason })
      if (reading?.status !== "fresh") return yield* refuse(reading !== undefined && "reason" in reading ? reading.reason : "No fresh comparison returned")
      const facts = yield* decodeMergeFiles(reading.value).pipe(Effect.mapError(() => refuse("Unreadable comparison")))
      if (facts.head !== view.headRefOid) return yield* refuse("The comparison is not for the checked head")
      return facts.files
    }),
    write: (operation, url, view) => Effect.map(exchange([], [{
      kind: "execute", operation, input: { proposalId: url, expectedHead: view.headRefOid },
      key: { schema: "orc.command-key.v1", homeId, taskId, attemptId: null, action: operation + ":" + view.headRefOid }
    }]), (reply): RepositoryWrite => {
      const outcome = reply.results.at(0)?.outcome
      if (outcome === undefined) return { kind: "unconfirmed", detail: "No result returned by the repository adapter" }
      if (outcome.status === "confirmed") return { kind: "confirmed" }
      const detail = outcome.reason
      if (outcome.status !== "rejected") return { kind: "unconfirmed", detail }
      return {
        kind: detail === rejectedReason.behind ? "behind" : detail === rejectedReason.conflicted ? "conflicted" : detail === rejectedReason.moved ? "moved" : "unconfirmed",
        detail
      }
    })
  }
}
