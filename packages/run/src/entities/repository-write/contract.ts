import { type Effect, Schema } from "effect"
import type { AdapterResponseV1 } from "../../shared/dispatch-contract/index"
import { CommitSha } from "../pull-request/index"

export const GitHubTarget = Schema.Struct({
  hostname: Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9.-]*$/i)),
  owner: Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/i)),
  repo: Schema.String.check(Schema.isPattern(/^[a-z0-9_.-]+$/i), Schema.makeFilter((name) => name !== "." && name !== "..")),
  base: Schema.NonEmptyString
})
export const decodeTarget = Schema.decodeUnknownEffect(GitHubTarget)
export type GitHubTarget = typeof GitHubTarget.Type

const Publish = Schema.Struct({
  branch: Schema.NonEmptyString,
  head: CommitSha,
  title: Schema.NonEmptyString,
  body: Schema.String
})
const CheckedProposal = Schema.Struct({
  proposalId: Schema.NonEmptyString,
  expectedHead: CommitSha
})
const strict = { onExcessProperty: "error" } as const
const publish = Schema.decodeUnknownEffect(Publish)
const checkedProposal = Schema.decodeUnknownEffect(CheckedProposal)

export const decodePublish = (value: unknown): Effect.Effect<Publish, Schema.SchemaError> => publish(value, strict)
export const decodeCheckedProposal = (value: unknown): Effect.Effect<CheckedProposal, Schema.SchemaError> => checkedProposal(value, strict)
export type Publish = typeof Publish.Type
export type CheckedProposal = typeof CheckedProposal.Type

type Response = typeof AdapterResponseV1.Type
export type Outcome = Response["results"][number]["outcome"]
export type Reading = Response["observations"][number]["reading"]

export const rejectedReason = {
  behind: "behind",
  conflicted: "conflicted",
  moved: "The proposal no longer points to the checked commit"
} as const

export class RepositoryWriteError extends Schema.TaggedError<RepositoryWriteError>()("RepositoryWriteError", {
  detail: Schema.String
}) {}
