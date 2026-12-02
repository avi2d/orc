import { Clock, DateTime, Effect, Layer } from "effect";
import {
  type Captured,
  CommandRunner,
  decodeQuota,
  HarvestLogSource,
  type HarvestedReading,
  homeLogRoots,
  type LogFile,
  nothingCaptured,
  type Outcome,
  type QuotaProviderId,
  type QuotaRead,
  type QuotaReport,
  QuotaSource,
  quotaSourceLayerWithMappings,
  type Reading,
  readQuota,
  type SubquoMapping,
  stamped,
} from "@avi2dg/orc-schema";
import { fixture } from "./fixtures";

// The quota source asked about every provider, as when no log reading is fresh enough to stand in for one.
export const quotaReadOf = (subquo: Reading<QuotaReport>, logReadings: ReadonlyArray<HarvestedReading> = []): QuotaRead => ({
  subquo,
  logAccounts: [],
  logReadings,
  accounts: [],
});

const askedOnly = (report: Outcome<QuotaReport>, providers: ReadonlyArray<QuotaProviderId>): Outcome<QuotaReport> =>
  report.kind === "ok"
    ? { ...report, value: { ...report.value, providers: report.value.providers.filter((entry) => providers.includes(entry.provider)) } }
    : report;

export const recordedQuota: Effect.Effect<string> = Effect.sync(() => fixture("quota-axi/full.json"));

export const recordedQuotaSource = (answer: (providers: ReadonlyArray<QuotaProviderId>) => Effect.Effect<string>): Layer.Layer<QuotaSource> =>
  Layer.succeed(QuotaSource, { read: (providers) => stamped<QuotaReport, never>(Effect.map(answer(providers), decodeQuota)) });

export const reportFor = (asked: ReadonlyArray<QuotaProviderId>, text: string): string => {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null || !("providers" in parsed) || !Array.isArray(parsed.providers)) {
    throw new Error("the fixture holds no quota report");
  }
  const providers: ReadonlyArray<unknown> = parsed.providers;
  return JSON.stringify({
    ...parsed,
    providers: providers.filter(
      (entry) => typeof entry === "object" && entry !== null && "provider" in entry && asked.some((provider) => provider === entry.provider),
    ),
  });
};

const stoppedAt = (now: DateTime.Utc): Clock.Clock => {
  const millis = DateTime.toEpochMillis(now);
  const nanos = BigInt(millis) * 1_000_000n;
  return {
    currentTimeMillisUnsafe: () => millis,
    currentTimeMillis: Effect.succeed(millis),
    currentTimeNanosUnsafe: () => nanos,
    currentTimeNanos: Effect.succeed(nanos),
    monotonicTimeNanosUnsafe: () => nanos,
    monotonicTimeNanos: Effect.succeed(nanos),
    sleep: () => Effect.void,
  };
};

const subquoLayer = (snapshotJson: string, mappings: ReadonlyArray<SubquoMapping>) =>
  quotaSourceLayerWithMappings(Effect.succeed(mappings)).pipe(
    Layer.provide(Layer.succeed(CommandRunner, { run: () => Effect.succeed(snapshotJson) })),
  );

const isoInstant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u;

const shiftedBy = (value: unknown, millis: number): unknown => {
  if (typeof value === "string") return isoInstant.test(value) ? new Date(Date.parse(value) + millis).toISOString() : value;
  if (Array.isArray(value)) return value.map((item: unknown) => shiftedBy(item, millis));
  if (typeof value === "object" && value !== null) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shiftedBy(item, millis)]));
  return value;
};

// The recorded subquo snapshot with every instant moved by one offset, so it was written at the given instant and its readings are still fresh.
export const subquoSnapshotAt = (writtenAt: DateTime.Utc): string => {
  const recorded: unknown = JSON.parse(fixture("subquo/fresh-read.json"));
  if (typeof recorded !== "object" || recorded === null || !("writtenAt" in recorded) || typeof recorded.writtenAt !== "string") {
    throw new Error("the fixture holds no subquo snapshot");
  }
  return JSON.stringify(shiftedBy(recorded, DateTime.toEpochMillis(writtenAt) - Date.parse(recorded.writtenAt)));
};

// The subquo source with no mappings, answering `subquo read --json` with the recorded snapshot written at the given instant.
export const recordedSubquoSource = (writtenAt: DateTime.Utc): Layer.Layer<QuotaSource> =>
  subquoLayer(subquoSnapshotAt(writtenAt), []);

const logLayer = (logs: ReadonlyArray<LogFile>, captured: Captured) =>
  Layer.succeed(HarvestLogSource, { read: () => Effect.succeed({ home: "/home/tester", roots: homeLogRoots("/home/tester"), files: logs, captured }) });

// The subquo source asked about the given providers, run at a recorded instant over a recorded snapshot.
export const subquoReading = (
  snapshotJson: string,
  now: DateTime.Utc,
  providers: ReadonlyArray<QuotaProviderId>,
  mappings: ReadonlyArray<SubquoMapping> = [],
): Reading<QuotaReport> =>
  Effect.runSync(
    Effect.flatMap(QuotaSource, (source) => source.read(providers)).pipe(
      Effect.provide(subquoLayer(snapshotJson, mappings)),
      Effect.provideService(Clock.Clock, stoppedAt(now)),
    ),
  );

// The shared read over a recorded subquo snapshot and log files already on hand, run at a recorded instant.
export const subquoQuotaRead = (
  snapshotJson: string,
  now: DateTime.Utc,
  logs: ReadonlyArray<LogFile>,
  mappings: ReadonlyArray<SubquoMapping> = [],
): QuotaRead =>
  Effect.runSync(
    readQuota.pipe(
      Effect.provide(Layer.merge(subquoLayer(snapshotJson, mappings), logLayer(logs, nothingCaptured))),
      Effect.provideService(Clock.Clock, stoppedAt(now)),
    ),
  );

// The shared read, run at a recorded instant over log files already on hand and a recorded report.
export const recordedQuotaRead = (
  quotaJson: string,
  now: DateTime.Utc,
  logs: ReadonlyArray<LogFile>,
  captured: Captured = nothingCaptured,
): QuotaRead =>
  Effect.runSync(
    readQuota.pipe(
      Effect.provide(
        Layer.merge(
          Layer.succeed(QuotaSource, {
            read: (providers) => Effect.succeed({ ...askedOnly(decodeQuota(quotaJson), providers), capturedAt: now }),
          }),
          logLayer(logs, captured),
        ),
      ),
      Effect.provideService(Clock.Clock, stoppedAt(now)),
    ),
  );
