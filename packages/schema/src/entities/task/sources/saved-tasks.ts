import { type Config, DateTime, Effect, FileSystem, Layer, Option } from "effect";
import { machineNames } from "../../../shared/config";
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

export const savedTasksPanelLayer = (
  local: string | undefined,
  remote: string | undefined,
): Layer.Layer<LocalTasks | TasksMachines, Config.ConfigError, FileSystem.FileSystem> => Layer.unwrap(
  Effect.gen(function* () {
    const names = yield* machineNames;
    const fs = yield* FileSystem.FileSystem;
    const here = local === undefined ? Option.none() : Option.some(machineOf(fs, names.local, local));
    const there = remote === undefined ? [] : [machineOf(fs, names.remote, remote)];
    return Layer.merge(
      Layer.succeed(LocalTasks, here),
      Layer.succeed(TasksMachines, [...Option.toArray(here), ...there]),
    );
  }),
);
