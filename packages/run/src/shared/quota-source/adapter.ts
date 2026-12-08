import { Clock, Effect, Result, Schema } from "effect"
import { type AdapterResponseV1, decodeAdapterRequest } from "../dispatch-contract/index"
import { runQuotaCommand } from "./quota-command"
import { readSubquoSnapshot, type SubquoAccount, subquoAccountReading } from "./subquo"

type Response = typeof AdapterResponseV1.Type
type Observation = Response["observations"][number]
type Reading = Observation["reading"]

const quotaKind = "quota"
const maxReadingAgeMillis = 120_000

const QuotaEvidence = Schema.Struct({
  remainingPercent: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  validUntil: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
})
const decodeEvidence = Schema.decodeUnknownResult(QuotaEvidence)

const unknownQuota = (reason: string): Reading => ({ status: "unknown", reason })

const quotaReading = (account: SubquoAccount, now: number): Reading => {
  const { observation } = account
  if (observation.status === "unavailable") return unknownQuota(observation.code)

  const observedAt = Date.parse(observation.observedAt)
  if (now < observedAt) return unknownQuota("subquo observation is dated in the future")
  if (observation.status === "stale") return { status: "stale", observedAt, value: null }

  const validUntil = observation.windows.reduce(
    (deadline, window) => window.resetsAt === null ? deadline : Math.min(deadline, Date.parse(window.resetsAt)),
    Math.min(Date.parse(observation.validUntil), observedAt + maxReadingAgeMillis)
  )
  if (now >= validUntil) return { status: "stale", observedAt, value: null }

  const reading = subquoAccountReading(account, now)
  if (reading.kind === "unusable") return unknownQuota(reading.reason)
  const value = { remainingPercent: reading.remainingPercent, validUntil } satisfies typeof QuotaEvidence.Type
  return { status: "fresh", observedAt, value }
}

export const quotaPercentAt = (observation: Observation, now: number): number | undefined => {
  const { kind, reading } = observation
  if (kind !== quotaKind || reading.status !== "fresh") return undefined
  const evidence = decodeEvidence(reading.value, { onExcessProperty: "error" })
  if (Result.isFailure(evidence)) return undefined
  const { remainingPercent, validUntil } = evidence.success
  return reading.observedAt <= now && now < Math.min(validUntil, reading.observedAt + maxReadingAgeMillis)
    ? remainingPercent
    : undefined
}

const readSnapshot = Effect.fnUntraced(function*(program: string) {
  const run = yield* runQuotaCommand([program, "read", "--json"])
  if (run.kind === "failed") return run
  return readSubquoSnapshot(run.document)
})

const readQuotaAccounts = Effect.fnUntraced(function*(ids: ReadonlySet<string>, program: string) {
  if (ids.size === 0) return new Map<string, Reading>()
  const snapshot = yield* readSnapshot(program)
  if (snapshot.kind !== "ok") {
    return new Map(Array.from(ids, (id) => [id, unknownQuota(snapshot.reason)] as const))
  }
  const accounts = new Map(snapshot.entries.map((account) => [account.id, account]))
  const now = yield* Clock.currentTimeMillis
  return new Map(Array.from(ids, (id) => {
    const account = accounts.get(id)
    return [id, account === undefined ? unknownQuota("the subquo snapshot names no account " + id) : quotaReading(account, now)] as const
  }))
})

export const runQuotaAdapter = Effect.fnUntraced(function*(input: string, subquoExecutable?: string) {
  const request = yield* decodeAdapterRequest(input)
  const quotaIds = new Set(request.queries.filter(({ kind }) => kind === quotaKind).map(({ objectId }) => objectId))
  const readings = yield* readQuotaAccounts(quotaIds, subquoExecutable ?? "subquo")
  const observations = request.queries.map((query): Observation => ({
    schema: "orc.observation.v1",
    ...query,
    reading: query.kind === quotaKind
      ? readings.get(query.objectId) ?? unknownQuota("the account has no quota reading")
      : { status: "unsupported", reason: "the quota adapter only reads quota" }
  }))
  return {
    schema: "orc.adapter.response.v1",
    observations,
    results: request.commands.map(({ key }) => ({
      key,
      outcome: { status: "unsupported", reason: "the quota adapter does not run commands" }
    }))
  } satisfies Response
})
