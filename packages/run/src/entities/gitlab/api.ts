import { type Cause, Duration, Effect, Schema } from "effect"

export const Sha = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/))
const PositiveId = Schema.Int.check(Schema.isGreaterThan(0))

const Proposal = Schema.Struct({
  iid: PositiveId,
  sha: Sha,
  source_project_id: PositiveId,
  target_project_id: PositiveId,
  source_branch: Schema.NonEmptyString,
  target_branch: Schema.NonEmptyString
})

export const ProposalDetail = Schema.Struct({
  ...Proposal.fields,
  state: Schema.Literals(["opened", "closed", "merged", "locked"]),
  draft: Schema.Boolean,
  detailed_merge_status: Schema.NonEmptyString,
  head_pipeline: Schema.optionalKey(Schema.NullOr(Schema.Struct({ sha: Sha, status: Schema.NonEmptyString })))
})

export type Proposal = typeof Proposal.Type

class GitLabReadError extends Schema.TaggedError<GitLabReadError>()("GitLabReadError", {}) {}

type Transport = (url: URL, options: RequestInit) => Promise<Response>
type Read<A> = Effect.Effect<A, GitLabReadError | Cause.TimeoutError | Schema.SchemaError>

export type Api = {
  readonly list: (source: string, target: string) => Read<ReadonlyArray<Proposal>>
  readonly create: (source: string, target: string, title: string) => Read<Proposal>
  readonly read: (iid: number) => Read<typeof ProposalDetail.Type>
}

export const makeApi = (project: URL, readToken: () => string | undefined, transport: Transport): Api => {
  const collection = new URL("/api/v4/projects/" + encodeURIComponent(project.pathname.slice(1)) + "/merge_requests", project)
  const request = (url: URL, body?: Record<string, string>) =>
    Effect.tryPromise({
      try: (signal) => {
        const token = readToken()
        if (!token) return Promise.reject(new GitLabReadError())
        return transport(url, {
          method: body === undefined ? "GET" : "POST",
          headers: { "private-token": token, "content-type": "application/json" },
          redirect: "error",
          signal,
          ...(body === undefined ? {} : { body: JSON.stringify(body) })
        }).then((reply) => reply.ok ? reply.text() : Promise.reject(new GitLabReadError()))
      },
      catch: () => new GitLabReadError()
    }).pipe(Effect.timeout(Duration.seconds(20)))

  return {
    list: (source: string, target: string) => {
      const url = new URL(collection)
      url.search = new URLSearchParams({ scope: "all", source_branch: source, target_branch: target, per_page: "2" }).toString()
      return request(url).pipe(Effect.flatMap(decodeList))
    },
    create: (source: string, target: string, title: string) =>
      request(collection, { source_branch: source, target_branch: target, title }).pipe(Effect.flatMap(decodeProposal)),
    read: (iid: number) => request(new URL(collection.href + "/" + iid)).pipe(Effect.flatMap(decodeDetail))
  }
}

const decodeList = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Proposal)))
const decodeProposal = Schema.decodeUnknownEffect(Schema.fromJsonString(Proposal))
const decodeDetail = Schema.decodeUnknownEffect(Schema.fromJsonString(ProposalDetail))
