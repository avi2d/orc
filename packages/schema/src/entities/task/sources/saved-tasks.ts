import { type Config, DateTime, Effect, FileSystem, Layer, Option } from "effect";
import { dashboardCacheDirectory, machineNames, selector } from "../../../shared/config";
import { readSnapshotFile, type Reading } from "../../../shared/lib";
import { decodeTasksReport, type ReportedTasks } from "../contract/tasks";
import { LocalTasks, type TasksMachine, TasksMachines } from "./tasks";

const machineOf = (fs: FileSystem.FileSystem, name: string, file: string): TasksMachine => ({
  name,
  read: Effect.gen(function* () {
    const report = yield* readSnapshotFile(fs, file, decodeTasksReport);
    if (report.kind !== "ok") return { ...report, capturedAt: yield* DateTime.now };
    return { kind: "ok", value: { ...report.value, fromSnapshot: true }, capturedAt: report.value.generatedAt } satisfies Reading<ReportedTasks>;
  }),
});

const sources = Effect.gen(function* () {
  const names = yield* machineNames;
  const directory = yield* dashboardCacheDirectory;
  const local = yield* selector("ORC_DASH_TASKS_SNAPSHOT");
  const remote = yield* selector("ORC_DASH_REMOTE_TASKS_SNAPSHOT");
  const fs = yield* FileSystem.FileSystem;
  return {
    local: machineOf(fs, names.local, local ?? `${directory}/tasks-report.json`),
    remote: remote === undefined ? [] : [machineOf(fs, names.remote, remote)],
  };
});

export const savedTasksPanelLayer: Layer.Layer<LocalTasks | TasksMachines, Config.ConfigError, FileSystem.FileSystem> = Layer.unwrap(
  Effect.map(sources, ({ local, remote }) => Layer.merge(
    Layer.succeed(LocalTasks, Option.some(local)),
    Layer.succeed(TasksMachines, [local, ...remote]),
  )),
);
