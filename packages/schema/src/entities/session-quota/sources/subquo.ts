import { DateTime, Duration, Effect, Layer, Schema } from "effect";
import { nativeKeys } from "./account-join";
import { type QuotaProvider, type QuotaProviderId, QuotaSource, type QuotaWindow } from "./quota";
import type { DashConfig } from "../../../shared/config";
import { CommandRunner, decodeJson, runDecoded, stamped } from "../../../shared/lib";
import { linearPace } from "./window-sources";

const Instant = Schema.DateTimeUtcFromString;
const Label = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,63}$/u));
const FailureCode = Schema.Literals(["timeout", "rate_limited", "auth_required", "auth_unverified"]);
type SubquoWindowSchema<T extends Schema.Top> = Schema.Union<readonly [
  Schema.Struct<{
    readonly id: typeof Label;
    readonly scope: Schema.optionalKey<typeof Label>;
    readonly percentLeft: typeof Schema.Null;
    readonly resetsAt: typeof Schema.Null;
    readonly status: Schema.Literal<"not_returned">;
  }>,
  Schema.Struct<{
    readonly id: typeof Label;
    readonly scope: typeof Label;
    readonly percentLeft: Schema.NullOr<typeof Schema.Finite>;
    readonly resetsAt: Schema.NullOr<T>;
    readonly status: Schema.optionalKey<typeof Schema.String>;
  }>,
]>;

export const subquoWindowOf = <T extends Schema.Top>(timestamp: T): SubquoWindowSchema<T> => Schema.Union([
  Schema.Struct({
    id: Label,
    scope: Schema.optionalKey(Label),
    percentLeft: Schema.Null,
    resetsAt: Schema.Null,
    status: Schema.Literal("not_returned"),
  }),
  Schema.Struct({
    id: Label,
    scope: Label,
    percentLeft: Schema.NullOr(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
    resetsAt: Schema.NullOr(timestamp),
    status: Schema.optionalKey(Schema.String),
  }),
]);
const Window = subquoWindowOf(Instant);
const Windows = Schema.NonEmptyArray(Window).check(
  Schema.makeFilter((windows) => new Set(windows.map((window) => window.id)).size === windows.length),
);
const Observation = Schema.Union([
  Schema.Struct({ status: Schema.Literal("fresh"), observedAt: Instant, validUntil: Instant, source: Schema.Literal("provider"), windows: Windows }).check(
    Schema.makeFilter(({ observedAt, validUntil, windows }) =>
      DateTime.toEpochMillis(validUntil) === windows.reduce(
        (end, window) => window.resetsAt === null ? end : Math.min(end, DateTime.toEpochMillis(window.resetsAt)),
        DateTime.toEpochMillis(observedAt) + 120_000,
      ),
    ),
  ),
  Schema.Struct({ status: Schema.Literal("stale"), observedAt: Instant, source: Schema.Literal("provider"), windows: Windows, code: Schema.NullOr(FailureCode) }),
  Schema.Struct({ status: Schema.Literal("unavailable"), code: FailureCode }),
]);
const Snapshot = Schema.Struct({
  version: Schema.Literal("subquo.v1"),
  writtenAt: Instant,
  accounts: Schema.Array(Schema.Struct({
    id: Label,
    provider: Schema.Literals(["claude", "codex", "opencode-go"]),
    observation: Observation,
    loginEndsInDays: Schema.optionalKey(Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 })))),
  })),
}).check(Schema.makeFilter(({ accounts, writtenAt }) => {
  if (new Set(accounts.map((account) => account.id)).size !== accounts.length) return false;
  const written = DateTime.toEpochMillis(writtenAt);
  return accounts.every(({ observation }) =>
    observation.status === "unavailable" ||
    (DateTime.toEpochMillis(observation.observedAt) <= written &&
      (observation.status === "stale" || written < DateTime.toEpochMillis(observation.validUntil))),
  );
}));

export type SubquoMapping = NonNullable<DashConfig["subquoAccounts"]>[number];

type SubquoObservation = typeof Observation.Type;
type SubquoAccount = (typeof Snapshot.Type)["accounts"][number];

type AccountKeys = readonly [primary: string, ...aliases: Array<string>];

const mappingOf = (account: SubquoAccount, mappings: ReadonlyArray<SubquoMapping>) =>
  mappings.find((mapping) => mapping.provider === account.provider && mapping.subquoId === account.id);

const accountKeysOf = (account: SubquoAccount, accounts: ReadonlyArray<SubquoAccount>, mappings: ReadonlyArray<SubquoMapping>): AccountKeys => {
  const mapped = mappingOf(account, mappings);
  if (mapped !== undefined) return [mapped.accountKey];
  const native = nativeKeys[account.provider];
  const peerKey = native ?? "default";
  const claimed = mappings.some((mapping) => mapping.provider === account.provider && mapping.accountKey === peerKey);
  const ambiguous = accounts.some((other) => other.id !== account.id && other.provider === account.provider && mappingOf(other, mappings) === undefined);
  if (claimed || ambiguous) return [account.id];
  if (native !== undefined) return [native];
  return account.id === account.provider ? [account.id, peerKey] : [account.id];
};

// A log read names a harness's own login by its accountKeys alone, so a subquo read of that login carries no accountKey either.
const ownKey = (provider: QuotaProviderId, key: string): string | undefined => key === nativeKeys[provider] ? undefined : key;

const subquoFailure = (id: string, observation: SubquoObservation, now: DateTime.Utc): string => {
  if (observation.status === "unavailable") return `subquo reads ${id} unavailable: ${observation.code}`;
  if (observation.status === "stale") return `subquo reads ${id} stale${observation.code === null ? "" : `: ${observation.code}`}`;
  if (DateTime.toEpochMillis(now) >= DateTime.toEpochMillis(observation.validUntil)) return `subquo reading for ${id} expired`;
  return `subquo has no usable windows for ${id}`;
};

const quotaWindowId = (provider: QuotaProviderId, id: string, scope: string): string | undefined => {
  if (scope !== "all") return undefined;
  if (id === "five-hour") return provider === "opencode-go" ? "rolling" : "five_hour";
  if (id === "weekly") return provider === "claude" ? "seven_day" : "weekly";
  if (provider === "opencode-go" && (id === "rolling" || id === "monthly")) return id;
  return undefined;
};

const freshAt = (observation: SubquoObservation, now: DateTime.Utc): observation is Extract<SubquoObservation, { readonly status: "fresh" }> =>
  observation.status === "fresh" &&
  DateTime.toEpochMillis(observation.observedAt) <= DateTime.toEpochMillis(now) &&
  DateTime.toEpochMillis(now) < DateTime.toEpochMillis(observation.validUntil);

const paceOf = (cycleSeconds: number | undefined, percentLeft: number, resetsAt: DateTime.Utc, now: DateTime.Utc) =>
  cycleSeconds === undefined
    ? {}
    : { pace: linearPace(cycleSeconds, percentLeft, DateTime.toEpochMillis(resetsAt), DateTime.toEpochMillis(now)) };

interface WindowShape {
  readonly label: string;
  readonly kind: QuotaWindow["kind"];
  readonly windowSeconds?: number;
}

const windowShape = (id: string, subquoId: string): WindowShape => {
  if (id === "five_hour") return { label: "session", kind: "session", windowSeconds: 18_000 };
  if (id === "rolling" && subquoId === "five-hour") return { label: "rolling", kind: "unknown", windowSeconds: 18_000 };
  if (id === "seven_day" || id === "weekly") return { label: "week", kind: "weekly", windowSeconds: 604_800 };
  if (id === "monthly") return { label: "month", kind: "monthly" };
  return { label: "rolling", kind: "unknown" };
};

const standaloneSubquo = (
  { provider, observation }: SubquoAccount,
  accountKeys: AccountKeys,
  now: DateTime.Utc,
): QuotaProvider | undefined => {
  if (!freshAt(observation, now)) return undefined;
  const windows = observation.windows.flatMap((window): ReadonlyArray<QuotaWindow> => {
    const id = quotaWindowId(provider, window.id, window.scope ?? "all");
    if (id === undefined || window.percentLeft === null || window.resetsAt === null) return [];
    const shape = windowShape(id, window.id);
    return [{
      id,
      ...shape,
      ...paceOf(shape.windowSeconds, window.percentLeft, window.resetsAt, now),
      percentRemaining: window.percentLeft,
      resetsAt: window.resetsAt,
      subquoReadAt: observation.observedAt,
    }];
  });
  if (windows.length === 0) return undefined;
  const [key] = accountKeys;
  return {
    provider,
    ...(ownKey(provider, key) === undefined ? {} : { accountKey: key }),
    accountKeys,
    windows,
    state: { status: "fresh", stale: false, refreshedAt: observation.observedAt },
  };
};

export const quotaSourceLayerWithMappings = <E, R>(
  mappings: Effect.Effect<ReadonlyArray<SubquoMapping>, E, R>,
): Layer.Layer<QuotaSource, E, CommandRunner | R> => Layer.effect(
  QuotaSource,
  Effect.gen(function* () {
    const runner = yield* CommandRunner;
    const configured = yield* mappings;
    return {
      read: (providers: ReadonlyArray<QuotaProviderId>) => Effect.gen(function* () {
        const snapshot = yield* Effect.provideService(
          stamped(runDecoded({ argv: ["subquo", "read", "--json"], timeout: Duration.seconds(15) }, decodeJson(Snapshot))),
          CommandRunner,
          runner,
        );
        if (snapshot.kind !== "ok") return snapshot;
        const now = yield* DateTime.now;
        const accounts = snapshot.value.accounts.filter((account) => providers.includes(account.provider));
        const entries = accounts.map((account) => {
          const accountKeys = accountKeysOf(account, accounts, configured);
          const found = standaloneSubquo(account, accountKeys, now);
          if (found !== undefined) return found;
          return {
            provider: account.provider,
            accountKey: ownKey(account.provider, accountKeys[0]),
            accountKeys,
            kind: "unreachable" as const,
            reason: subquoFailure(account.id, account.observation, now),
          };
        });
        const missingMappings = configured.filter((mapping) =>
          providers.includes(mapping.provider) && !accounts.some((account) => account.provider === mapping.provider && account.id === mapping.subquoId),
        );
        return {
          kind: "ok" as const,
          capturedAt: snapshot.capturedAt,
          value: {
            generatedAt: now,
            providers: [...entries, ...missingMappings.map((mapping) => ({
              provider: mapping.provider,
              accountKey: ownKey(mapping.provider, mapping.accountKey),
              accountKeys: [mapping.accountKey],
              kind: "unreachable" as const,
              reason: `subquo has no ${mapping.provider} account ${mapping.subquoId}`,
            }))],
          },
        };
      }),
    };
  }),
);

export const quotaSourceLayer = quotaSourceLayerWithMappings(Effect.succeed([]));
