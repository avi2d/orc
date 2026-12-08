import { DateTime, Duration, Effect, type FileSystem, Schema } from "effect";
import type { Decoded } from "./decode";
import { type Outcome, unreachable } from "./reading";

const observedAt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const identifier = Schema.String.check(Schema.isPattern(/\S/u));

export const observationOf = <const Kind extends string, S extends Schema.Top>(
  kind: Kind,
  value: S,
): Schema.Struct<{
  readonly schema: Schema.Literal<"orc.observation.v1">;
  readonly kind: Schema.Literal<Kind>;
  readonly objectId: typeof identifier;
  readonly reading: Schema.Union<
    readonly [
      Schema.Struct<{ readonly status: Schema.Literals<readonly ["fresh", "stale"]>; readonly observedAt: typeof observedAt; readonly value: S }>,
      Schema.Struct<{ readonly status: Schema.Literals<readonly ["unknown", "unsupported"]>; readonly reason: typeof identifier }>,
    ]
  >;
}> =>
  Schema.Struct({
    schema: Schema.Literal("orc.observation.v1"),
    kind: Schema.Literal(kind),
    objectId: identifier,
    reading: Schema.Union([
      Schema.Struct({ status: Schema.Literals(["fresh", "stale"]), observedAt, value }),
      Schema.Struct({ status: Schema.Literals(["unknown", "unsupported"]), reason: identifier }),
    ]),
  });

export const observationIsStale = (status: "fresh" | "stale", capturedAt: DateTime.Utc, now: DateTime.Utc): boolean =>
  status === "stale" || snapshotIsStale(capturedAt, now);

const staleAfter = Duration.toMillis(Duration.minutes(10));

export const snapshotIsStale = (capturedAt: DateTime.Utc, now: DateTime.Utc): boolean =>
  DateTime.toEpochMillis(now) - DateTime.toEpochMillis(capturedAt) >= staleAfter;

export const readSnapshotFile = <A>(
  fs: FileSystem.FileSystem,
  file: string,
  decode: (text: string) => Decoded<A>,
): Effect.Effect<Outcome<A>> =>
  fs.readFileString(file).pipe(
    Effect.map(decode),
    Effect.catchTag("PlatformError", () => Effect.succeed(unreachable("snapshot is not readable: " + file))),
  );
