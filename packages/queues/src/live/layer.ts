import { Effect, Layer } from "effect";
import { BunFileSystem } from "@effect/platform-bun";
import { actionsSourceLayer, ciRunsLayer, heavyMachinesLayer, pueueMachinesLayer, runnerReposLayer, savedCiPanelLayer, selector } from "@avi2dg/orc-schema";
import { liveCommandRunner } from "@avi2dg/orc-ui";

const machineQueues = Layer.merge(pueueMachinesLayer, heavyMachinesLayer).pipe(Layer.provide(liveCommandRunner));

export const queueSourcesLive = Layer.merge(machineQueues, actionsSourceLayer.pipe(Layer.provide(liveCommandRunner)));

const panelCiSources = Layer.unwrap(Effect.gen(function* () {
  const path = yield* selector("ORC_DASH_CI_SNAPSHOT");
  return path === undefined
    ? Layer.merge(actionsSourceLayer, ciRunsLayer.pipe(Layer.provide(runnerReposLayer))).pipe(Layer.provide(liveCommandRunner))
    : savedCiPanelLayer(path).pipe(Layer.provide(BunFileSystem.layer));
}));

export const queuePanelSourcesLive = Layer.merge(machineQueues, panelCiSources);
