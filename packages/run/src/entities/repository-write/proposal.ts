import { Clock, Effect, Schema } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { ChangedFile, CommitSha, changedFile } from "../pull-request/index"
import { type CheckedProposal, type Outcome, type Reading, type RepositoryWriteError } from "./contract"
import { fromReply, type GitHub, hasTargetBase, PullDetail } from "./github"

const readPull = Effect.fnUntraced(function*(github: GitHub, number: string) {
  const result = yield* github.api([github.pulls + "/" + number])
  return yield* fromReply(result, PullDetail, "PR read")
})

const MergeReply = Schema.Struct({ merged: Schema.Boolean })
const CommitParents = Schema.Struct({ parents: Schema.Array(Schema.Struct({ sha: CommitSha })) })

type Operation = "update-branch" | "merge"

export const changeProposal = Effect.fnUntraced(function*(
  github: GitHub, operation: Operation, input: CheckedProposal
): Effect.fn.Return<Outcome, RepositoryWriteError, ChildProcessSpawner.ChildProcessSpawner> {
  const { proposalId, expectedHead } = input
  const number = github.proposalNumber(proposalId)
  if (number === null) return { status: "rejected", reason: "Proposal is not in the configured repository" }
  const pull = yield* readPull(github, number)
  if (String(pull.number) !== number || !hasTargetBase(github, pull)) {
    return { status: "rejected", reason: "Proposal does not target the configured base" }
  }
  if (pull.head.sha !== expectedHead) {
    if (operation === "update-branch") {
      const result = yield* github.api(["repos/" + github.slug + "/commits/" + pull.head.sha])
      const commit = yield* fromReply(result, CommitParents, "Commit parents")
      if (commit.parents.some((parent) => parent.sha === expectedHead)) {
        return { status: "confirmed", value: { proposalId, head: pull.head.sha } }
      }
    }
    return { status: "rejected", reason: "The proposal no longer points to the checked commit" }
  }

  const confirmed = { status: "confirmed", value: { proposalId, head: expectedHead } } as const
  if (operation === "merge" && pull.merged) return confirmed
  if (pull.state !== "open") return { status: "rejected", reason: "Proposal is not open" }

  const args = ["-X", "PUT", github.pulls + "/" + number + "/" + operation, "--input", "-"]
  if (operation === "update-branch") {
    const result = yield* github.api(args, JSON.stringify({ expected_head_sha: expectedHead }))
    return result.exitCode === 0 ? confirmed : { status: "unknown", reason: "Branch update was not confirmed" }
  }
  const result = yield* github.api(args, JSON.stringify({ sha: expectedHead, merge_method: "squash" }))
  const merged = yield* fromReply(result, MergeReply, "PR merge")
  return merged.merged ? confirmed : { status: "rejected", reason: "GitHub did not merge the proposal" }
})

const Comparison = Schema.Struct({
  files: Schema.Array(Schema.Struct({
    filename: Schema.NonEmptyString,
    status: Schema.Literals(["added", "modified", "removed", "renamed", "copied", "changed", "unchanged"]),
    previous_filename: Schema.optional(Schema.NonEmptyString),
    patch: Schema.optional(Schema.String)
  }))
})
const compareFileLimit = 300

const MergeFiles = Schema.Struct({ base: CommitSha, head: CommitSha, files: Schema.Array(ChangedFile) })
export const decodeMergeFiles = Schema.decodeUnknownEffect(MergeFiles)

export const mergeFiles = Effect.fnUntraced(function*(
  github: GitHub, proposalId: string
): Effect.fn.Return<Reading, RepositoryWriteError, ChildProcessSpawner.ChildProcessSpawner> {
  const number = github.proposalNumber(proposalId)
  if (number === null) return { status: "unknown", reason: "Proposal is not in the configured repository" }
  const pull = yield* readPull(github, number)
  if (String(pull.number) !== number || !hasTargetBase(github, pull) || pull.state !== "open") {
    return { status: "unknown", reason: "Proposal is not open against the configured base" }
  }
  const compared = yield* github.compare(pull.base.sha, pull.head.sha)
  const diff = yield* fromReply(compared, Comparison, "PR comparison")
  if (diff.files.length === 0 || diff.files.length >= compareFileLimit ||
      diff.files.some((file) => file.status === "renamed" && file.previous_filename === undefined)) {
    return { status: "unknown", reason: "GitHub did not return the complete comparison" }
  }
  const files = diff.files.map((file) => changedFile({
    path: file.filename, previous: file.previous_filename, status: file.status, patch: file.patch
  }))
  const observedAt = yield* Clock.currentTimeMillis
  return { status: "fresh", observedAt, value: { base: pull.base.sha, head: pull.head.sha, files } }
})
