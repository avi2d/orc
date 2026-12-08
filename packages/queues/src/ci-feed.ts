import { DateTime, Effect, Option, type Scope } from "effect";
import { CiCodec, type CiReport, CiRuns, observationIsStale, polled, type Reading, type SavedReadings, savedStandIn, type Shown, type SnapshotReading, slowReadsCadence, type Stamped } from "@avi2dg/orc-schema";

// unset: no repository to watch is configured, so the box says so rather than reading.
export type CiShown = { readonly kind: "unset" } | Shown<SnapshotReading<CiReport>>;

const unset: CiShown = { kind: "unset" };

const capturedStamped = (fresh: Option.Option<Stamped<Reading<CiReport>>>): Option.Option<Stamped<Reading<CiReport>>> =>
  Option.map(fresh, (answer) => ({ value: answer.value, at: DateTime.toEpochMillis(answer.value.capturedAt) }));

export const ciFeed: Effect.Effect<{ readonly read: Effect.Effect<CiShown>; readonly refreshing: Effect.Effect<boolean> }, never, CiRuns | SavedReadings | Scope.Scope> = Effect.gen(function* () {
  const runs = yield* CiRuns;
  if (Option.isNone(runs)) return { read: Effect.succeed(unset), refreshing: Effect.succeed(false) };
  const poll = yield* polled(runs.value.read, slowReadsCadence);
  if (runs.value.fromSnapshot === true) {
    const read = Effect.gen(function* (): Effect.fn.Return<CiShown> {
      const latest = yield* poll.latest;
      if (Option.isNone(latest)) return { kind: "pending" };
      const value = latest.value.value;
      const now = yield* DateTime.now;
      const kind = value.snapshotStatus !== undefined && observationIsStale(value.snapshotStatus, value.capturedAt, now) ? "saved" : "live";
      return { kind, value, at: DateTime.toEpochMillis(value.capturedAt) };
    });
    return { read, refreshing: poll.refreshing };
  }
  const standIn = yield* savedStandIn("ci", CiCodec);
  return { read: Effect.flatMap(poll.latest, (fresh) => standIn(capturedStamped(fresh))), refreshing: poll.refreshing };
});
