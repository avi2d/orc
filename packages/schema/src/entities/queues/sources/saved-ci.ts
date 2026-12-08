import { type Config, DateTime, Effect, FileSystem, Layer, Option } from "effect";
import { dashboardCacheDirectory, selector } from "../../../shared/config";
import { decodeJson, observationOf, readSnapshotFile, unreachable } from "../../../shared/lib";
import { type ActionRun, ActionsSource } from "./actions";
import { CiReport, CiRuns, type SnapshotReading } from "./ci-runs";

const decodeCiSnapshot = decodeJson(observationOf("ci-runs", CiReport));

const ciReading = Effect.fnUntraced(function*(fs: FileSystem.FileSystem, path: string): Effect.fn.Return<SnapshotReading<CiReport>> {
  const snapshot = yield* readSnapshotFile(fs, path, decodeCiSnapshot);
  if (snapshot.kind !== "ok") return { ...snapshot, capturedAt: yield* DateTime.now };
  const reading = snapshot.value.reading;
  if (!("value" in reading)) return { ...unreachable(reading.reason), capturedAt: yield* DateTime.now };
  return {
    kind: "ok",
    snapshotStatus: reading.status,
    capturedAt: DateTime.makeUnsafe(reading.observedAt),
    value: reading.value,
  };
});

const actionsFor = (read: SnapshotReading<CiReport>, repo: string | undefined): SnapshotReading<ReadonlyArray<ActionRun>> => {
  if (read.kind !== "ok") return read;
  const { capturedAt, snapshotStatus } = read;
  if (repo !== undefined) {
    const failure = read.value.failures.find((item) => item.repo === repo);
    if (failure !== undefined) return { ...failure.failure, capturedAt };
    if (!read.value.repos.includes(repo)) return { ...unreachable("CI snapshot does not cover " + repo), capturedAt };
  }
  if (repo === undefined && read.value.failures.length > 0)
    return { ...unreachable("CI runs not read for " + read.value.failures.map((item) => item.repo).join(", ")), capturedAt };
  const runs = read.value.runs.flatMap((run): ReadonlyArray<ActionRun> => (repo !== undefined && run.repo !== repo) || run.status === "done" ? [] : [{
    databaseId: run.id,
    workflowName: run.workflow,
    displayTitle: run.displayTitle ?? run.branch ?? run.workflow,
    status: run.status === "running" ? "in_progress" : "queued",
    createdAt: run.createdAt,
  }]);
  return { kind: "ok", value: runs, capturedAt, ...(snapshotStatus === undefined ? {} : { snapshotStatus }) };
};

const sources = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* dashboardCacheDirectory;
  const path = (yield* selector("ORC_DASH_CI_SNAPSHOT")) ?? `${directory}/ci-runs.json`;
  const repo = yield* selector("ORC_DASH_ACTIONS_REPO");
  const read = ciReading(fs, path);
  return Layer.merge(
    Layer.succeed(CiRuns, Option.some({ read, fromSnapshot: true })),
    Layer.succeed(ActionsSource, {
      repo: repo ?? "watched repositories",
      fromSnapshot: true,
      read: Effect.map(read, (report) => actionsFor(report, repo)),
    }),
  );
});

export const savedCiPanelLayer: Layer.Layer<CiRuns | ActionsSource, Config.ConfigError, FileSystem.FileSystem> = Layer.unwrap(sources);
