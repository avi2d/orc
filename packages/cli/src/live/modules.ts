import { BunFileSystem } from "@effect/platform-bun";
import { type Config, Duration, Effect, Layer, Option } from "effect";
import { alertSourcesLive } from "@avi2dg/orc-alerts";
import { dispatchSourcesLive } from "@avi2dg/orc-dispatch";
import { conversationSourceLive } from "@avi2dg/orc-ledger";
import { queueFeedLayer, queuePanelSourcesLive } from "@avi2dg/orc-queues";
import {
  attentionSourceLayer,
  configuredQuotaSourceLayer,
  hostSourcesLayer,
  linuxTaskProcessesSourceLayer,
  macTaskProcessesSourceLayer,
  machineSchedulesLayer,
  savedSchedulesPanelLayer,
  orcMachinesLayer,
  orcQuotaSourceLayer,
  quotaFeedLayer,
  remoteTaskHistoryLayer,
  remoteTaskLiveLayer,
  resourceMachinesLayer,
  RemoteTaskHistory,
  RemoteTaskLive,
  runnerReposLayer,
  selector,
  type ConfigRefused,
  noSavedReadings,
  type ReadMode,
  ReadModeReference,
  savedReadingsLayer,
  sessionsFeedLayer,
  taskSamplesSourceLayer,
  savedTasksPanelLayer,
  tasksMachinesLayer,
  watchedLocalTasksLayerWithin,
} from "@avi2dg/orc-schema";
import { harvestLogSourceLive, sessionSourcesLive } from "@avi2dg/orc-session-quota";
import { taskBoardFeedLayer } from "@avi2dg/orc-tasks";
import { liveCommandRunner } from "@avi2dg/orc-ui";
import type { ModuleSources } from "../modules";

const onMac = process.platform === "darwin";

const taskSources = Layer.unwrap(Effect.gen(function* () {
  const local = yield* selector("ORC_DASH_TASKS_SNAPSHOT");
  const remote = yield* selector("ORC_DASH_REMOTE_TASKS_SNAPSHOT");
  if (local !== undefined || remote !== undefined) return Layer.mergeAll(
    savedTasksPanelLayer(local, remote),
    Layer.succeed(RemoteTaskHistory, Option.none()),
    Layer.succeed(RemoteTaskLive, Option.none()),
  );
  return Layer.mergeAll(
    watchedLocalTasksLayerWithin(Duration.minutes(2)),
    tasksMachinesLayer,
    remoteTaskHistoryLayer,
    remoteTaskLiveLayer,
  );
})).pipe(Layer.provide(BunFileSystem.layer));

const schedulesSources = Layer.unwrap(Effect.gen(function* () {
  const path = yield* selector("ORC_DASH_SCHEDULES_SNAPSHOT");
  const host = onMac ? "mac" : "linux";
  return path === undefined
    ? machineSchedulesLayer(host).pipe(Layer.provide(runnerReposLayer))
    : savedSchedulesPanelLayer(host, path).pipe(Layer.provide(BunFileSystem.layer));
}));

const commandSources = Layer.mergeAll(
  configuredQuotaSourceLayer.pipe(Layer.provide(BunFileSystem.layer)),
  orcQuotaSourceLayer,
  attentionSourceLayer,
  hostSourcesLayer,
  resourceMachinesLayer,
  onMac ? macTaskProcessesSourceLayer : linuxTaskProcessesSourceLayer,
  orcMachinesLayer,
  taskSources,
  schedulesSources,
).pipe(Layer.provide(liveCommandRunner));

const sources = Layer.mergeAll(
  commandSources,
  taskSamplesSourceLayer.pipe(Layer.provide(BunFileSystem.layer)),
  harvestLogSourceLive,
  sessionSourcesLive,
  conversationSourceLive,
  queuePanelSourcesLive,
  alertSourcesLive,
  dispatchSourcesLive,
);

export const moduleFeeds = Layer.mergeAll(taskBoardFeedLayer, queueFeedLayer).pipe(Layer.provideMerge(sessionsFeedLayer), Layer.provideMerge(quotaFeedLayer));

// A print reads every source once and waits for it, so no saved copy stands in and none is written.
const savedFor = (mode: ReadMode) => (mode === "live" ? savedReadingsLayer.pipe(Layer.provide(BunFileSystem.layer)) : noSavedReadings);

// Feeds choose live or print reads as they are built, so the read mode is provided outside the layer that builds them.
export const withModules =
  (mode: ReadMode) =>
  <A, E>(effect: Effect.Effect<A, E, ModuleSources>): Effect.Effect<A, E | Config.ConfigError | ConfigRefused> =>
    effect.pipe(Effect.provide(moduleFeeds.pipe(Layer.provideMerge(Layer.merge(sources, savedFor(mode))))), Effect.provideService(ReadModeReference, mode));
