import { DateTime, Duration, Effect, FileSystem, Layer, Schema } from "effect";
import { CommandRunner, decodeJson, observationOf, ok, type Outcome, readSnapshotFile, rejected, runDecoded, unreachable } from "../../../shared/lib";
import { type CronSchedule, cronRead, MachineSchedules, readMachineSchedules, type ScheduleHost, type ScheduleRead, workflowCrons } from "./schedules";

const WorkflowPath = Schema.String.check(Schema.isPattern(/^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/u));
const Sha = Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u));
const LocalWorkflows = Schema.Struct({
  source: Schema.Literal("checkout"),
  checkout: Schema.String.check(Schema.isPattern(/^\//u)),
  sha: Sha,
  workflows: Schema.Array(Schema.Struct({ path: WorkflowPath, state: Schema.Literals(["active", "disabled"]) })),
});

const Repo = Schema.Struct({
  repo: Schema.NonEmptyString,
  workflows: Schema.Union([LocalWorkflows, Schema.Struct({ source: Schema.Literal("unknown"), reason: Schema.NonEmptyString })]),
});

const decodeSchedules = decodeJson(observationOf("workflow-schedules", Schema.Array(Repo)));

const gitTimeout = Duration.seconds(5);

const cronsFor = (entry: typeof Repo.Type, kept: Map<string, ReadonlyArray<CronSchedule>>): Effect.Effect<Outcome<ReadonlyArray<CronSchedule>>, never, CommandRunner> =>
  Effect.gen(function* () {
    const { repo, workflows: source } = entry;
    if (source.source === "unknown") return unreachable(source.reason);
    const paths = source.workflows.map((workflow) => workflow.path);
    if (paths.length !== new Set(paths).size) return rejected("snapshot lists a workflow path twice");
    const perFile = yield* Effect.forEach(source.workflows.filter((workflow) => workflow.state === "active"), ({ path }) =>
      Effect.gen(function* () {
        const key = JSON.stringify([source.checkout, source.sha, path]);
        const cached = kept.get(key);
        if (cached !== undefined) return ok(cached);
        const read = yield* runDecoded({
          argv: ["git", "--no-replace-objects", "-C", source.checkout, "cat-file", "blob", `${source.sha}:${path}`],
          timeout: gitTimeout,
        }, (yaml) => workflowCrons(repo, path, yaml));
        if (read.kind === "ok") kept.set(key, read.value);
        return read;
      }), { concurrency: 4 });
    const failed = perFile.find((outcome) => outcome.kind !== "ok");
    return failed ?? ok(perFile.flatMap((outcome) => outcome.kind === "ok" ? outcome.value.map((cron) => ({ ...cron, repo })) : []));
  });

const readWorkflowSchedules = Effect.fnUntraced(function*(fs: FileSystem.FileSystem, file: string, kept: Map<string, ReadonlyArray<CronSchedule>>): Effect.fn.Return<ScheduleRead, never, CommandRunner> {
  const snapshot = yield* readSnapshotFile(fs, file, decodeSchedules);
  if (snapshot.kind !== "ok") return { source: "CI", outcome: snapshot, unread: [] };
  const { reading } = snapshot.value;
  if (!("value" in reading)) return { source: "CI", outcome: unreachable(reading.reason), unread: [] };
  const referenced = new Set(reading.value.flatMap(({ workflows }) => workflows.source === "checkout"
    ? workflows.workflows.map(({ path }) => JSON.stringify([workflows.checkout, workflows.sha, path]))
    : []));
  for (const key of kept.keys()) if (!referenced.has(key)) kept.delete(key);
  const repos = yield* Effect.forEach(reading.value, (entry) =>
    Effect.map(cronsFor(entry, kept), (crons) => ({ repo: entry.repo, crons })), { concurrency: 4 });
  return { ...cronRead(repos), observation: { status: reading.status, capturedAt: DateTime.makeUnsafe(reading.observedAt) } };
});

export const savedSchedulesPanelLayer = (host: ScheduleHost, file: string): Layer.Layer<MachineSchedules, never, FileSystem.FileSystem | CommandRunner> =>
  Layer.effect(MachineSchedules, Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const runner = yield* CommandRunner;
    const kept = new Map<string, ReadonlyArray<CronSchedule>>();
    const read = Effect.all([readMachineSchedules(host), readWorkflowSchedules(fs, file, kept)], { concurrency: "unbounded" });
    return { read: Effect.provideService(read, CommandRunner, runner) };
  }));
