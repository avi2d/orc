import { BunFileSystem } from "@effect/platform-bun";
import { type Config, Effect, Layer } from "effect";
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
  savedSchedulesPanelLayer,
  orcMachinesLayer,
  orcQuotaSourceLayer,
  quotaFeedLayer,
  remoteTaskHistoryLayer,
  remoteTaskLiveLayer,
  resourceMachinesLayer,
  type ConfigRefused,
  noSavedReadings,
  type ReadMode,
  ReadModeReference,
  savedReadingsLayer,
  sessionsFeedLayer,
  taskSamplesSourceLayer,
  savedTasksPanelLayer,
} from "@avi2dg/orc-schema";
import { harvestLogSourceLive, sessionSourcesLive } from "@avi2dg/orc-session-quota";
import { taskBoardFeedLayer } from "@avi2dg/orc-tasks";
import { liveCommandRunner } from "@avi2dg/orc-ui";
import type { ModuleSources } from "../modules";

const onMac = process.platform === "darwin";

const commandSources = Layer.mergeAll(
  configuredQuotaSourceLayer.pipe(Layer.provide(BunFileSystem.layer)),
  orcQuotaSourceLayer,
  attentionSourceLayer,
  hostSourcesLayer,
  resourceMachinesLayer,
  onMac ? macTaskProcessesSourceLayer : linuxTaskProcessesSourceLayer,
  orcMachinesLayer,
  remoteTaskHistoryLayer,
  remoteTaskLiveLayer,
  savedSchedulesPanelLayer(onMac ? "mac" : "linux").pipe(Layer.provide(BunFileSystem.layer)),
).pipe(Layer.provide(liveCommandRunner));

const sources = Layer.mergeAll(
  commandSources,
  savedTasksPanelLayer.pipe(Layer.provide(BunFileSystem.layer)),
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
