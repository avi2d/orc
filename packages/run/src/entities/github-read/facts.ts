import { Effect, Schema } from "effect"

const Sha = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/))
const Rollup = Schema.NullOr(Schema.Struct({
  state: Schema.Literals(["ERROR", "EXPECTED", "FAILURE", "PENDING", "SUCCESS"])
}))
const Commit = Schema.Struct({ oid: Sha, statusCheckRollup: Rollup })

const PullRequest = Schema.Struct({
  state: Schema.Literals(["OPEN", "CLOSED", "MERGED"]),
  headRefOid: Sha,
  baseRefName: Schema.NonEmptyString,
  mergeable: Schema.Literals(["MERGEABLE", "CONFLICTING", "UNKNOWN"]),
  mergeCommit: Schema.NullOr(Schema.Struct({ oid: Sha })),
  mergedAt: Schema.NullOr(Schema.NonEmptyString),
  commits: Schema.Struct({ nodes: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Struct({ commit: Commit })))) })
})

const decodePullRequest = Schema.decodeUnknownEffect(Schema.Struct({ pullRequest: PullRequest }))

export const pullRequestField = (number: number): string =>
  "pullRequest(number: " + number + ") {" +
  " state headRefOid baseRefName mergeable mergeCommit { oid } mergedAt" +
  " commits(last: 1) { nodes { commit { oid statusCheckRollup { state } } } } }"

export const pullRequestFact = (input: unknown): Effect.Effect<Schema.Json, Schema.SchemaError> => decodePullRequest(input).pipe(
  Effect.map(({ pullRequest: { commits, ...pullRequest } }) => {
    const head = commits.nodes?.at(0)?.commit
    return {
      ...pullRequest,
      headCi: head?.oid === pullRequest.headRefOid ? { checkState: head.statusCheckRollup?.state ?? null } : null
    }
  })
)

const decodeBaseCi = Schema.decodeUnknownEffect(Schema.Struct({
  defaultBranchRef: Schema.Struct({ name: Schema.NonEmptyString, target: Commit })
}))

export const baseCiField =
  "defaultBranchRef { name target { ... on Commit { oid statusCheckRollup { state } } } }"

export const baseCiFact = (input: unknown): Effect.Effect<Schema.Json, Schema.SchemaError> => decodeBaseCi(input).pipe(
  Effect.map(({ defaultBranchRef: { name, target } }) => ({
    branch: name, sha: target.oid, checkState: target.statusCheckRollup?.state ?? null
  }))
)

const Count = Schema.Struct({ totalCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) })
const decodeUpstream = Schema.decodeUnknownEffect(Schema.Struct({
  issueOrPullRequest: Schema.Union([
    Schema.Struct({ type: Schema.Literal("Issue"), state: Schema.Literals(["OPEN", "CLOSED"]), comments: Count }),
    Schema.Struct({
      type: Schema.Literal("PullRequest"), state: PullRequest.fields.state, headRefOid: Sha, comments: Count, reviews: Count
    })
  ])
}))

export const upstreamField = (number: number): string =>
  "issueOrPullRequest(number: " + number + ") { type: __typename" +
  " ... on Issue { state comments { totalCount } }" +
  " ... on PullRequest { state comments { totalCount } reviews { totalCount } headRefOid } }"

export const upstreamFact = (input: unknown): Effect.Effect<Schema.Json, Schema.SchemaError> => decodeUpstream(input).pipe(
  Effect.map(({ issueOrPullRequest: item }): Schema.Json => item.type === "Issue"
    ? { kind: "issue", state: item.state, comments: item.comments.totalCount }
    : { kind: "pull", state: item.state, comments: item.comments.totalCount, reviews: item.reviews.totalCount, head: item.headRefOid })
)
