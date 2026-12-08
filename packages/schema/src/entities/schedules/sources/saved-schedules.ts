import { type Config, DateTime, Duration, Effect, FileSystem, Layer, Schema } from "effect";
import { dashboardCacheDirectory, selector } from "../../../shared/config";
import { CommandRunner, decodeJson, observationOf, ok, type Outcome, readSnapshotFile, rejected, runDecoded, unreachable } from "../../../shared/lib";
import { type CronSchedule, cronRead, MachineSchedules, readMachineSchedules, type ScheduleHost, type ScheduleRead, workflowCrons } from "./schedules";

const WorkflowPath = Schema.String.check(Schema.isPattern(/^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/u));
const Sha = Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u));
const Disabled = Schema.Struct({ path: WorkflowPath, state: Schema.Literal("disabled") });
const active = { path: WorkflowPath, state: Schema.Literal("active") };

const LocalWorkflows = Schema.Struct({
  source: Schema.Literal("checkout"),
  checkout: Schema.String.check(Schema.isPattern(/^\//u)),
  sha: Sha,
  workflows: Schema.Array(Schema.Union([Schema.Struct(active), Disabled])),
});

const SavedWorkflows = Schema.Struct({
  source: Schema.Literal("snapshot"),
  sha: Sha,
  workflows: Schema.Array(Schema.Union([Schema.Struct({ ...active, yaml: Schema.String }), Disabled])),
});

const Repo = Schema.Struct({
  repo: Schema.NonEmptyString,
  workflows: Schema.Union([LocalWorkflows, SavedWorkflows, Schema.Struct({ source: Schema.Literal("unknown"), reason: Schema.NonEmptyString })]),
});

const decodeSchedules = decodeJson(observationOf("workflow-schedules", Schema.Array(Repo)));

const gitTimeout = Duration.seconds(5);

const cronsFor = (entry: typeof Repo.Type): Effect.Effect<Outcome<ReadonlyArray<CronSchedule>>, never, CommandRunner> =>
  Effect.gen(function* () {
    const { repo, workflows: source } = entry;
    if (source.source === "unknown") return unreachable(source.reason);
    const paths = source.workflows.map((workflow) => workflow.path);
    if (paths.length !== new Set(paths).size) return rejected("snapshot lists a workflow path twice");
    const perFile = source.source === "snapshot"
      ? source.workflows.flatMap((workflow) => workflow.state === "disabled" ? [] : [workflowCrons(repo, workflow.path, workflow.yaml)])
      : yield* Effect.forEach(source.workflows.filter((workflow) => workflow.state === "active"), ({ path }) =>
          runDecoded({
            argv: ["git", "--no-lazy-fetch", "--no-replace-objects", "-C", source.checkout, "cat-file", "blob", `${source.sha}:${path}`],
            timeout: gitTimeout,
          }, (yaml) => workflowCrons(repo, path, yaml)),
        { concurrency: 4 });
    const failed = perFile.find((outcome) => outcome.kind !== "ok");
    return failed ?? ok(perFile.flatMap((outcome) => outcome.kind === "ok" ? outcome.value : []));
  });

const readWorkflowSchedules = Effect.fnUntraced(function*(fs: FileSystem.FileSystem, file: string): Effect.fn.Return<ScheduleRead, never, CommandRunner> {
  const snapshot = yield* readSnapshotFile(fs, file, decodeSchedules);
  if (snapshot.kind !== "ok") return { source: "CI", outcome: snapshot, unread: [] };
  const { reading } = snapshot.value;
  if (!("value" in reading)) return { source: "CI", outcome: unreachable(reading.reason), unread: [] };
  const repos = yield* Effect.forEach(reading.value, (entry) =>
    Effect.map(cronsFor(entry), (crons) => ({ repo: entry.repo, crons })), { concurrency: 4 });
  return { ...cronRead(repos), observation: { status: reading.status, capturedAt: DateTime.makeUnsafe(reading.observedAt) } };
});

export const savedSchedulesPanelLayer = (host: ScheduleHost): Layer.Layer<MachineSchedules, Config.ConfigError, FileSystem.FileSystem | CommandRunner> =>
  Layer.effect(MachineSchedules, Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const runner = yield* CommandRunner;
    const directory = yield* dashboardCacheDirectory;
    const file = (yield* selector("ORC_DASH_SCHEDULES_SNAPSHOT")) ?? `${directory}/workflow-schedules.json`;
    const read = Effect.all([readMachineSchedules(host), readWorkflowSchedules(fs, file)], { concurrency: "unbounded" });
    return { read: Effect.provideService(read, CommandRunner, runner) };
  }));
