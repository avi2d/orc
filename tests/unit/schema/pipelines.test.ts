import { describe, expect, test } from "bun:test";
import { ConfigProvider, Effect, Layer } from "effect";
import {
  type Command,
  CommandRunner,
  CommandUnreachable,
  OrcMachines,
  orcMachinesLayer,
  type PipelineFolder,
} from "@avi2dg/orc-schema";
import { fixture } from "../../lib/fixtures";
import { valueOf } from "../../lib/outcomes";

const harbor = "/home/example/work/harbor";

const pipelineCopy = "/home/example/.no-mistakes/worktrees/0a1b2c3d4e5f/01EXAMPLERUN";

const recorded = (asked: Array<Command>) => (command: Command): Effect.Effect<string, CommandUnreachable> => {
  asked.push(command);
  const line = command.argv.join(" ");
  if (command.cwd === pipelineCopy) return Effect.fail(new CommandUnreachable({ reason: "orc exited 1: cannot read run history" }));
  if (line === "orc runs --json --local") return Effect.succeed(fixture("orc/runs.json"));
  if (line.startsWith("orc show ")) return Effect.succeed(fixture("orc/show.json"));
  return Effect.fail(new CommandUnreachable({ reason: `unexpected ${line}` }));
};

const readOrc = (folders: ReadonlyArray<PipelineFolder>) => {
  const asked: Array<Command> = [];
  const read = Effect.gen(function* () {
    const machines = yield* OrcMachines;
    return yield* machines[0]?.read(folders) ?? Effect.die("no machine");
  }).pipe(Effect.provide(orcMachinesLayer.pipe(Layer.provide(Layer.succeed(CommandRunner, { run: recorded(asked) })))));
  return Effect.runPromise(Effect.map(read, (reading) => ({ reading, asked })));
};

describe("orc reads the folders its open runs work in", () => {
  test("orc runs lists in each folder, and the branch newest run reads in detail", async () => {
    const { reading, asked } = await readOrc([{ folder: harbor, branches: ["fm/orc-step-7"] }]);
    expect(asked.map((command) => [command.argv.join(" "), command.cwd])).toEqual([
      ["orc runs --json --local", harbor],
      ["orc show 20261024-091523-7f3a9c --json", harbor],
    ]);
    expect(valueOf(reading).runs.map((run) => run.id)).toEqual(["20261024-091523-7f3a9c", "20261023-141007-2b8e51"]);
    expect(valueOf(reading).runs.find((run) => run.id === "20261024-091523-7f3a9c")?.stages.map((stage) => stage.name)).toEqual([
      "implement",
    ]);
    expect(valueOf(reading).runs.find((run) => run.id === "20261023-141007-2b8e51")?.stages).toEqual([]);
  });

  test("a branch the listing never names reads no detail", async () => {
    const { reading, asked } = await readOrc([{ folder: harbor, branches: ["fm/never-recorded"] }]);
    expect(asked.map((command) => [command.argv.join(" "), command.cwd])).toEqual([["orc runs --json --local", harbor]]);
    expect(valueOf(reading).runs.map((run) => run.stages.length)).toEqual([0, 0]);
  });

  test("a folder orc cannot read leaves the runs another folder read", async () => {
    const { reading } = await readOrc([
      { folder: pipelineCopy, branches: ["fm/orc-step-7"] },
      { folder: harbor, branches: ["fm/orc-step-7"] },
    ]);
    expect(valueOf(reading).runs.map((run) => run.id)).toEqual(["20261024-091523-7f3a9c", "20261023-141007-2b8e51"]);
  });

  test("no open orc task runs nothing", async () => {
    const { reading, asked } = await readOrc([]);
    expect(valueOf(reading).runs).toEqual([]);
    expect(asked).toEqual([]);
  });
});

describe("pipelines ride the other machine's tasks route", () => {
  const kelp = "/home/south/work/kelp";

  const env = {
    ORC_DASH_MACHINE: "north",
    ORC_DASH_REMOTE_MACHINE: "south",
    ORC_DASH_REMOTE_TASKS: "ssh -o BatchMode=yes south.example.com 'harbor-tasks --json'",
  };

  const withEnv = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provide(effect, ConfigProvider.layer(ConfigProvider.fromEnvRecord(env)));

  const remoteRecorded = (asked: Array<Command>) => (command: Command): Effect.Effect<string, CommandUnreachable> => {
    asked.push(command);
    const line = command.argv.join(" ");
    if (line.includes("orc runs --json")) return Effect.succeed(fixture("orc/runs.json"));
    if (line.includes("orc show ") && line.includes("--json")) return Effect.succeed(fixture("orc/show.json"));
    return Effect.fail(new CommandUnreachable({ reason: `unexpected ${line}` }));
  };

  const readRemoteOrc = (folders: ReadonlyArray<PipelineFolder>) => {
    const asked: Array<Command> = [];
    const read = withEnv(
      Effect.gen(function* () {
        const machines = yield* OrcMachines;
        return yield* machines[1]?.read(folders) ?? Effect.die("no remote machine");
      }).pipe(Effect.provide(orcMachinesLayer.pipe(Layer.provide(Layer.succeed(CommandRunner, { run: remoteRecorded(asked) }))))),
    );
    return Effect.runPromise(Effect.map(read, (reading) => ({ reading, asked })));
  };

  test("the other machine's orc runs list in its folder over ssh", async () => {
    const { reading, asked } = await readRemoteOrc([{ folder: kelp, branches: [] }]);
    expect(asked.map((command) => command.argv)).toEqual([
      ["sh", "-c", String.raw`ssh -o BatchMode=yes south.example.com 'cd '\''/home/south/work/kelp'\'' && orc runs --json --local'`],
    ]);
    expect(valueOf(reading).runs.map((run) => run.id)).toEqual(["20261024-091523-7f3a9c", "20261023-141007-2b8e51"]);
  });

  test("the other machine's orc run detail reads by the listing's id over ssh", async () => {
    const { reading, asked } = await readRemoteOrc([{ folder: kelp, branches: ["fm/orc-step-7"] }]);
    expect(asked.map((command) => command.argv)).toEqual([
      ["sh", "-c", String.raw`ssh -o BatchMode=yes south.example.com 'cd '\''/home/south/work/kelp'\'' && orc runs --json --local'`],
      ["sh", "-c", String.raw`ssh -o BatchMode=yes south.example.com 'cd '\''/home/south/work/kelp'\'' && orc show '\''20261024-091523-7f3a9c'\'' --json'`],
    ]);
    expect(valueOf(reading).runs.find((run) => run.id === "20261024-091523-7f3a9c")?.stages.map((stage) => stage.name)).toEqual([
      "implement",
    ]);
  });

  test("no remote tasks route leaves this machine's pipelines alone", async () => {
    const names = await Effect.runPromise(
      Effect.gen(function* () {
        const orcs = yield* OrcMachines;
        return orcs.map((machine) => machine.name);
      }).pipe(
        Effect.provide(
          orcMachinesLayer.pipe(
            Layer.provide(Layer.succeed(CommandRunner, { run: () => Effect.die("no command runs") })),
            Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnvRecord({}))),
          ),
        ),
      ),
    );
    expect(names).toEqual(["local"]);
  });
});
