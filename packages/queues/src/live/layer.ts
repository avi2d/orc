import { Layer } from "effect";
import { BunFileSystem } from "@effect/platform-bun";
import { actionsSourceLayer, heavyMachinesLayer, pueueMachinesLayer, savedCiPanelLayer } from "@avi2dg/orc-schema";
import { liveCommandRunner } from "@avi2dg/orc-ui";

const machineQueues = Layer.merge(pueueMachinesLayer, heavyMachinesLayer).pipe(Layer.provide(liveCommandRunner));

export const queueSourcesLive = Layer.merge(machineQueues, actionsSourceLayer.pipe(Layer.provide(liveCommandRunner)));

export const queuePanelSourcesLive = Layer.merge(machineQueues, savedCiPanelLayer.pipe(Layer.provide(BunFileSystem.layer)));
