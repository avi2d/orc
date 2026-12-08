import { Array as Arr, Clock, Duration, Effect, Schema } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { type AdapterRequestV1, type AdapterResponseV1, decodeAdapterRequest } from "../../shared/dispatch-contract/index"
import { capture, type Captured, type RunnerError } from "../../shared/process/index"
import { itemAt, repositoryAt, RepositoryUrl } from "./address"
import { baseCiFact, baseCiField, proposalFact, proposalField, pullRequestFact, pullRequestField, upstreamFact, upstreamField } from "./facts"

const Settings = Schema.Struct({ repositories: Schema.Record(Schema.NonEmptyString, RepositoryUrl) })
const decodeSettings = Schema.decodeUnknownEffect(Settings)

type Request = typeof AdapterRequestV1.Type
type Response = typeof AdapterResponseV1.Type
type Query = Request["queries"][number]
type Reading = Response["observations"][number]["reading"]

type GraphqlRead = (host: string, document: string) => Effect.Effect<Pick<Captured, "stdout" | "exitCode">, RunnerError, ChildProcessSpawner.ChildProcessSpawner>
const readGraphql: GraphqlRead = (host, document) =>
  capture(["gh", "api", "--hostname", host, "graphql", "-f", "query=" + document], null)

const GraphqlReply = Schema.fromJsonString(Schema.Struct({
  data: Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown))),
  errors: Schema.optionalKey(Schema.Array(Schema.Struct({
    path: Schema.optionalKey(Schema.Array(Schema.Union([Schema.String, Schema.Int])))
  })))
}))
const decodeGraphql = Schema.decodeUnknownEffect(GraphqlReply)

interface ReadPlan {
  readonly host: string
  readonly selection: string
  readonly decode: (input: unknown) => Effect.Effect<Schema.Json, Schema.SchemaError>
}

type Repository = NonNullable<ReturnType<typeof repositoryAt>>
type Repositories = ReadonlyMap<string, Repository>

const repositoryPlan = ({ host, owner, repo }: Repository, field: string, decode: ReadPlan["decode"]): ReadPlan => ({
  host,
  selection: `repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) { ${field} }`,
  decode
})

const planFor = ({ kind, objectId }: Query, repositories: Repositories): ReadPlan | Reading => {
  switch (kind) {
    case "base-ci": {
      const repo = repositories.get(objectId)
      return repo === undefined
        ? { status: "unknown", reason: "No GitHub repository is configured for this project" }
        : repositoryPlan(repo, baseCiField, baseCiFact)
    }
    case "proposal":
    case "pull-request": {
      const item = itemAt(objectId)
      return item?.path !== "pull"
        ? { status: "unknown", reason: "Expected a GitHub pull request URL" }
        : kind === "proposal"
          ? repositoryPlan(item, proposalField(item.number), proposalFact)
          : repositoryPlan(item, pullRequestField(item.number), pullRequestFact)
    }
    case "upstream": {
      const item = itemAt(objectId)
      return item === undefined
        ? { status: "unknown", reason: "Expected a GitHub issue or pull request URL" }
        : repositoryPlan(item, upstreamField(item.number), upstreamFact)
    }
    default:
      return { status: "unsupported", reason: "GitHub reader does not support this query kind" }
  }
}

const planKey = ({ host, selection }: ReadPlan) => host + "/" + selection
const aliasOf = (index: number) => "r" + index
const unavailable = { status: "unknown", reason: "GitHub did not return a usable reading" } satisfies Reading
const timedOut = { status: "unknown", reason: "GitHub batch timed out" } satisfies Reading

const readingsFor = (plans: ReadonlyArray<ReadPlan>, reading: Reading) =>
  plans.map((plan) => [planKey(plan), reading] as const)

const readBatch = (read: GraphqlRead, host: string, plans: ReadonlyArray<ReadPlan>) =>
  Effect.gen(function*() {
    const aliases = new Map(plans.map((plan, index) => [aliasOf(index), plan]))
    const document = "query { " + [...aliases].map(([alias, plan]) => alias + ": " + plan.selection).join(" ") + " }"
    const reply = yield* read(host, document)
    const { data, errors = [] } = yield* decodeGraphql(reply.stdout)
    const failed = new Set(errors.map((error) => error.path?.at(0)))
    const unusable = data == null || [...failed].some((alias) => typeof alias !== "string" || !aliases.has(alias))
      || (reply.exitCode !== 0 && errors.length === 0)
    if (unusable) {
      return readingsFor(plans, unavailable)
    }
    const observedAt = yield* Clock.currentTimeMillis
    return yield* Effect.forEach(aliases, ([alias, plan]) =>
      (failed.has(alias)
        ? Effect.succeed(unavailable)
        : plan.decode(data[alias]).pipe(
          Effect.map((value) => ({ status: "fresh", observedAt, value } satisfies Reading)),
          Effect.catchTag("SchemaError", () => Effect.succeed(unavailable))
        )).pipe(Effect.map((reading) => [planKey(plan), reading] as const)))
  }).pipe(
    Effect.catchTags({
      RunnerError: () => Effect.succeed(readingsFor(plans, unavailable)),
      SchemaError: () => Effect.succeed(readingsFor(plans, unavailable))
    }),
    Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: () => Effect.succeed(readingsFor(plans, timedOut)) })
  )

const readMany = Effect.fnUntraced(function*(read: GraphqlRead, repositories: Repositories, request: Request): Effect.fn.Return<Response, never, ChildProcessSpawner.ChildProcessSpawner> {
  const queries = request.queries.map((query) => ({ query, plan: planFor(query, repositories) }))
  const unique = new Map(queries.flatMap(({ plan }) => "selection" in plan ? [[planKey(plan), plan] as const] : []))
  const hosts = Map.groupBy(unique.values(), (plan) => plan.host)
  const batches = yield* Effect.forEach(hosts, ([host, plans]) =>
    Effect.forEach(Arr.chunksOf(plans, 20), (batch) => readBatch(read, host, batch)), { concurrency: 4 })
  const byPlan = new Map(batches.flat(2))
  return {
    schema: "orc.adapter.response.v1",
    observations: queries.map(({ query, plan }) => ({
      schema: "orc.observation.v1", ...query, reading: "selection" in plan ? byPlan.get(planKey(plan)) ?? unavailable : plan
    })),
    results: request.commands.map(({ key }) => ({ key, outcome: { status: "unsupported", reason: "GitHub reader does not execute commands" } }))
  }
})

export const makeGitHubReadAdapter = (
  settings: unknown,
  read: GraphqlRead = readGraphql
): Effect.Effect<(message: unknown) => Effect.Effect<Response, Schema.SchemaError, ChildProcessSpawner.ChildProcessSpawner>, Schema.SchemaError> =>
  decodeSettings(settings, { onExcessProperty: "error" }).pipe(
    Effect.map(({ repositories }) => {
      const configured = new Map(Object.entries(repositories).flatMap(([project, url]) => {
        const repo = repositoryAt(url)
        return repo === undefined ? [] : [[project, repo] as const]
      }))
      return (message: unknown) => decodeAdapterRequest(message).pipe(Effect.flatMap((request) => readMany(read, configured, request)))
    })
  )
