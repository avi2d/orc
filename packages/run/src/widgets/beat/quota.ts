import { Clock, Effect, type Path, Result, Schema } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { type Account, duplicateOf, type ProviderRoom, providerOf, type ReviewerCredential, roomAtFloor } from "../../shared/config/index"
import { type AccountReading, type CommandFailureCause, runQuotaCommand } from "./quota-command"
import { decodeSubquo, isSubquoDocument, type SubquoFailureCause } from "./subquo"

type UnreadQuota = {
  readonly kind: "unread"
  readonly cause: CommandFailureCause | SubquoFailureCause
  readonly reason: string
}

export type QuotaReading =
  | UnreadQuota
  | {
    readonly kind: "read"
    readonly floorPercent: number
    readonly accounts: ReadonlyArray<AccountReading>
    readonly pick: string | null
  }

export interface QuotaSettings {
  readonly perTaskRouting?: boolean
  readonly command: readonly [string, ...Array<string>]
  readonly accounts: ReadonlyArray<{ readonly name: string }>
  readonly floorPercent: number
}

const QUOTA_JSON_SCHEMA = "orc.quota.v1" as const

const Percent = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 }))

const QuotaAccount = Schema.Union([
  Schema.Struct({ name: Schema.String, remainingPercent: Percent }),
  Schema.Struct({ name: Schema.String, unusable: Schema.String })
])
type QuotaAccount = typeof QuotaAccount.Type

const QuotaDocument = Schema.Struct({ schema: Schema.Literal(QUOTA_JSON_SCHEMA), accounts: Schema.Array(QuotaAccount) })

const unreadSchema = (reason: string): UnreadQuota => ({ kind: "unread", cause: "schema", reason })

const readAccount = (entry: QuotaAccount | undefined, account: string): AccountReading => {
  if (entry === undefined) {
    return { account, kind: "unusable", reason: "the quota command names no account " + account }
  }
  return "unusable" in entry
    ? { account, kind: "unusable", reason: entry.unusable }
    : { account, kind: "usable", remainingPercent: entry.remainingPercent }
}

const readAccounts = (document: unknown, settings: QuotaSettings): UnreadQuota | ReadonlyArray<AccountReading> => {
  // An entry naming both remainingPercent and unusable matches the first member unless excess keys fail it.
  const decoded = Schema.decodeUnknownResult(QuotaDocument)(document, { onExcessProperty: "error", errors: "all" })
  if (Result.isFailure(decoded)) {
    return unreadSchema("the quota command printed no " + QUOTA_JSON_SCHEMA + " document: " + decoded.failure.message)
  }
  const duplicate = duplicateOf(decoded.success.accounts.map((entry) => entry.name))
  if (duplicate !== null) {
    return unreadSchema("the quota command names the account " + duplicate + " twice")
  }
  return settings.accounts.map(({ name }) => readAccount(decoded.success.accounts.find((entry) => entry.name === name), name))
}

const choose = (accounts: ReadonlyArray<AccountReading>, settings: QuotaSettings): QuotaReading => {
  let pick: { readonly account: string; readonly remainingPercent: number } | null = null
  for (const reading of accounts) {
    if (reading.kind === "usable" && roomAtFloor(reading.remainingPercent, settings.floorPercent) && reading.remainingPercent > (pick?.remainingPercent ?? -1)) {
      pick = reading
    }
  }
  return { kind: "read", floorPercent: settings.floorPercent, accounts, pick: settings.perTaskRouting === true ? null : pick?.account ?? null }
}

export const assessQuota = (document: unknown, settings: QuotaSettings): QuotaReading => {
  const accounts = readAccounts(document, settings)
  return "kind" in accounts ? accounts : choose(accounts, settings)
}

export const assessSubquo = (document: unknown, settings: QuotaSettings, nowMillis: number): QuotaReading => {
  const read = decodeSubquo(document, settings.accounts.map((account) => account.name), nowMillis)
  return read.kind === "ok" ? choose(read.accounts, settings) : { kind: "unread", cause: read.cause, reason: read.reason }
}

export const readQuota = (
  settings: QuotaSettings
): Effect.Effect<QuotaReading, never, ChildProcessSpawner.ChildProcessSpawner | Path.Path> =>
  Effect.gen(function*() {
    const run = yield* runQuotaCommand(settings.command)
    if (run.kind === "failed") {
      return { kind: "unread", cause: run.cause, reason: run.reason } satisfies QuotaReading
    }
    return isSubquoDocument(run.document)
      ? assessSubquo(run.document, settings, yield* Clock.currentTimeMillis)
      : assessQuota(run.document, settings)
  })

const describeAccount = (account: AccountReading): string =>
  account.kind === "usable"
    ? account.account + " " + account.remainingPercent + "% left" + (account.resetsAt === undefined ? "" : " until " + account.resetsAt)
    : account.account + " unusable, " + account.reason

const defaultAccount = (accounts: ReadonlyArray<Account>, { provider, credential }: ReviewerCredential): Account | string => {
  switch (credential.kind) {
    case "token-file":
      return accounts.find((account) => account.kind === "token-file" && account.tokenFile === credential.tokenFile)
        ?? "no quota account on " + provider + " holds its default token file " + (credential.tokenFile ?? "from " + credential.origin + ", which is unset")
    case "claude-config":
      return accounts.find((account) => account.kind === "claude-config" && Object.values(account.configDirs).includes(credential.configDir))
        ?? "no quota account on " + provider + " holds its default Claude config folder " + credential.configDir
    case "only-account":
      if (accounts.length === 0) {
        return "the quota names no account on " + provider
      }
      return accounts.length === 1 ? accounts[0] : "the quota names " + accounts.length.toString() + " accounts on " + provider + " and its default credential picks none of them"
  }
}

export const roomOnCredential = (
  reading: QuotaReading,
  quota: { readonly provider: string; readonly accounts: ReadonlyArray<Account> },
  reviewer: ReviewerCredential
): ProviderRoom => {
  if (reading.kind === "unread") {
    return { kind: "no-room", reason: "quota unread: " + reading.reason }
  }
  const account = defaultAccount(quota.accounts.filter((entry) => providerOf(quota, entry) === reviewer.provider), reviewer)
  if (typeof account === "string") {
    return { kind: "no-room", reason: account }
  }
  const read = reading.accounts.find((entry) => entry.account === account.name)
  if (read === undefined) {
    return { kind: "no-room", reason: "the quota reads no account " + account.name }
  }
  return read.kind === "usable" && roomAtFloor(read.remainingPercent, reading.floorPercent)
    ? { kind: "room" }
    : { kind: "no-room", reason: describeAccount(read) + ", floor " + reading.floorPercent + "%" }
}

export const describeQuota = (reading: QuotaReading, perTaskRouting = false): string => {
  if (reading.kind === "unread") {
    return "quota unread: " + reading.reason
  }
  const accounts = reading.accounts.map(describeAccount)
  const verdict = perTaskRouting && reading.accounts.some((account) => account.kind === "usable" && roomAtFloor(account.remainingPercent, reading.floorPercent))
    ? "dispatch rules pick an account for each task"
    : reading.pick === null ? "no account has room at or above the floor" : "runs use " + reading.pick
  return "quota: " + accounts.join(", ") + ", floor " + reading.floorPercent + "%: " + verdict
}
