import { Clock, Effect, Option, Schema } from "effect"
import { type AdapterRequestV1, type AdapterResponseV1, decodeAdapterRequest } from "../../shared/dispatch-contract/index"
import { type Api, makeApi, type Proposal, Sha } from "./api"
import { type Git, makeGit } from "./git"
import { proposalFact } from "./facts"

const ProjectUrl = Schema.URLFromString.check(Schema.makeFilter((url) =>
  url.protocol === "https:" && url.username === "" && url.password === "" && url.search === "" && url.hash === ""
  && /^(?:\/[a-z0-9_-][a-z0-9_.-]*){2,}$/i.test(url.pathname) && !url.pathname.endsWith(".git")
    ? undefined
    : "Expected an HTTPS GitLab project URL without credentials or a clone suffix"
))
const Branch = Schema.String.check(Schema.isPattern(
  /^(?!.*\.\.)(?!.*\.lock(?:\/|$))[a-z0-9_][a-z0-9._-]*(?:\/[a-z0-9_][a-z0-9._-]*)*$(?<!\.)/i
))
const HomeBranchComponent = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]*$/))
const decodeHomeBranchComponent = Schema.decodeUnknownEffect(HomeBranchComponent)
const Settings = Schema.Struct({
  projectUrl: ProjectUrl,
  checkout: Schema.NonEmptyString,
  targetBranch: Branch,
  sourceBranchPrefix: Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]*\/$/i))
})
const Publication = Schema.Struct({
  sourceBranch: Branch, targetBranch: Branch, headSha: Sha, title: Schema.NonEmptyString
})

const decodeSettings = Schema.decodeUnknownEffect(Settings)
const decodePublication = Schema.decodeUnknownEffect(Publication)
const strict = { onExcessProperty: "error" } as const

type Settings = typeof Settings.Type
type Publication = typeof Publication.Type
type Request = typeof AdapterRequestV1.Type
type Response = typeof AdapterResponseV1.Type
type Outcome = Response["results"][number]["outcome"]
type Reading = Response["observations"][number]["reading"]

const rejection = (reason: string): Outcome => ({ status: "rejected", reason })
const unknownPublication = { status: "unknown", reason: "GitLab publication could not be confirmed" } satisfies Outcome
const unknownReading = { status: "unknown", reason: "GitLab did not return a usable merge request" } satisfies Reading

const sameBranches = (proposal: Proposal, publication: Publication): boolean =>
  proposal.source_project_id === proposal.target_project_id
  && proposal.source_branch === publication.sourceBranch && proposal.target_branch === publication.targetBranch

const publish = (settings: Settings, api: Api, git: Git, prefix: string) =>
  Effect.fnUntraced(function*(publication: Publication, homeId: string): Effect.fn.Return<Outcome, never, Effect.Services<ReturnType<Git["read"]>>> {
    const { sourceBranch, targetBranch, headSha, title } = publication
    return yield* Effect.gen(function*() {
      const home = yield* decodeHomeBranchComponent(homeId).pipe(Effect.option)
      if (Option.isNone(home) || !sourceBranch.startsWith(settings.sourceBranchPrefix + home.value + "/")
        || sourceBranch === targetBranch || targetBranch !== settings.targetBranch) {
        return rejection("Publication is outside the home source branches or configured target branch")
      }

      const ref = "refs/heads/" + sourceBranch
      const remoteSha = yield* git.read(ref)
      if (remoteSha !== null && remoteSha !== headSha) return rejection("The remote branch points at a different commit")

      const matches = yield* api.list(sourceBranch, targetBranch)
      const existing = matches.at(0)
      if (matches.length > 1 || (existing !== undefined && (!sameBranches(existing, publication) || existing.sha !== headSha))) {
        return rejection("GitLab returned a conflicting merge request")
      }
      if (existing !== undefined && remoteSha === null) return unknownPublication

      if (remoteSha === null) {
        yield* git.create(ref, headSha)
      } else if (existing === undefined && (yield* git.read(ref)) !== headSha) {
        return rejection("The remote branch changed before merge request creation")
      }
      const proposal = existing ?? (yield* api.create(sourceBranch, targetBranch, title))
      if (!sameBranches(proposal, publication) || proposal.sha !== headSha || (yield* git.read(ref)) !== headSha) {
        return unknownPublication
      }
      return { status: "confirmed", value: { objectId: prefix + proposal.iid, headSha } } satisfies Outcome
    }).pipe(Effect.catchTags({
      GitLabReadError: () => Effect.succeed(unknownPublication),
      GitRefError: () => Effect.succeed(unknownPublication),
      RunnerError: () => Effect.succeed(unknownPublication),
      SchemaError: () => Effect.succeed(unknownPublication),
      TimeoutError: () => Effect.succeed(unknownPublication)
    }))
  })

const read = (api: Api, prefix: string) =>
  Effect.fnUntraced(function*(objectId: string): Effect.fn.Return<Reading> {
    const iid = Number(objectId.slice(prefix.length))
    if (!Number.isSafeInteger(iid) || iid < 1 || objectId !== prefix + iid) return unknownReading

    return yield* Effect.gen(function*() {
      const mr = yield* api.read(iid)
      if (mr.iid !== iid || mr.source_project_id !== mr.target_project_id) return unknownReading
      const observedAt = yield* Clock.currentTimeMillis
      return {
        status: "fresh", observedAt, value: proposalFact(mr)
      } satisfies Reading
    }).pipe(Effect.catchTags({
      GitLabReadError: () => Effect.succeed(unknownReading),
      SchemaError: () => Effect.succeed(unknownReading),
      TimeoutError: () => Effect.succeed(unknownReading)
    }))
  })

const runAdapter = (settings: Settings, readToken: () => string | undefined, transport: Parameters<typeof makeApi>[2]) => {
  const prefix = settings.projectUrl.href + "/-/merge_requests/"
  const api = makeApi(settings.projectUrl, readToken, transport)
  const execute = publish(settings, api, makeGit(settings.checkout, settings.projectUrl), prefix)
  const readProposal = read(api, prefix)

  return (input: unknown) => decodeAdapterRequest(input).pipe(Effect.flatMap(Effect.fnUntraced(function*(request: Request) {
    const results = yield* Effect.forEach(request.commands, ({ key, ...command }) => {
      const outcome = command.kind === "execute" && command.operation === "publish"
        ? decodePublication(command.input, strict).pipe(
          Effect.matchEffect({ onSuccess: (publication) => execute(publication, key.homeId), onFailure: () => Effect.succeed(rejection("Expected sourceBranch, targetBranch, headSha, and title")) })
        )
        : Effect.succeed({ status: "unsupported", reason: "The GitLab adapter only executes publish commands" } satisfies Outcome)
      return outcome.pipe(Effect.map((value) => ({ key, outcome: value })))
    })
    const byId = new Map(yield* Effect.forEach(
      new Set(request.queries.filter(({ kind }) => kind === "proposal").map(({ objectId }) => objectId)),
      (objectId) => readProposal(objectId).pipe(Effect.map((reading) => [objectId, reading] as const))
    ))
    const observations = request.queries.map((query): Response["observations"][number] => ({
      schema: "orc.observation.v1", ...query, reading: query.kind === "proposal"
        ? byId.get(query.objectId) ?? unknownReading
        : { status: "unsupported", reason: "The GitLab adapter only reads proposals" }
    }))
    return { schema: "orc.adapter.response.v1", observations, results } satisfies Response
  })))
}

type Adapter = ReturnType<typeof runAdapter>

export const makeGitLabAdapter = (
  settings: unknown, readToken: () => string | undefined, transport: Parameters<typeof makeApi>[2] = fetch
): Effect.Effect<Adapter, Schema.SchemaError> =>
  decodeSettings(settings, strict).pipe(Effect.map((decoded) => runAdapter(decoded, readToken, transport)))
