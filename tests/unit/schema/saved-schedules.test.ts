import { expect, test } from "bun:test";
import { Effect, FileSystem, Layer } from "effect";
import { CommandRunner, CommandUnreachable, MachineSchedules, savedSchedulesPanelLayer } from "@avi2dg/orc-schema";

const path = ".github/workflows/nightly.yml";
const sha = "a".repeat(40);
const entry = (repo: string, checkout = "/checkout", revision = sha, workflow = path, state: "active" | "disabled" = "active") => ({
  repo,
  workflows: { source: "checkout", checkout, sha: revision, workflows: [{ path: workflow, state }] },
});

const observation = (value: ReadonlyArray<ReturnType<typeof entry>>) => JSON.stringify({
  schema: "orc.observation.v1", kind: "workflow-schedules", objectId: "fixture",
  reading: { status: "fresh", observedAt: 0, value },
});

test("saved schedules reuse listed pinned blobs without retaining evicted versions or returning another label", async () => {
  let snapshot = observation([entry("example/first")]);
  let calls = 0;
  const layer = savedSchedulesPanelLayer("linux", "/snapshot.json").pipe(
    Layer.provide(FileSystem.layerNoop({ readFileString: () => Effect.sync(() => snapshot) })),
    Layer.provide(Layer.succeed(CommandRunner, {
      run: (command) => Effect.sync(() => {
        if (command.argv[0] !== "git") return "[]";
        calls += 1;
        return `name: workflow-${calls}\non:\n  schedule:\n    - cron: '0 4 * * *'\n`;
      }),
    })),
  );
  await Effect.runPromise(Effect.gen(function* () {
    const schedules = yield* MachineSchedules;
    const read = Effect.map(schedules.read, (sources) => sources.flatMap((source) =>
      source.source === "CI" && source.outcome.kind === "ok"
        ? source.outcome.value.flatMap((row) => row.kind === "CI" ? [[row.repo, row.name]] : [])
        : []));
    expect(yield* read).toEqual([["example/first", "workflow-1"]]);
    expect(yield* read).toEqual([["example/first", "workflow-1"]]);
    expect(calls).toBe(1);

    const readAfter = (next: string, expected: Array<Array<string>>) => {
      snapshot = next;
      return Effect.map(read, (rows) => expect(rows).toEqual(expected));
    };
    const renamed = [["example/renamed", "workflow-1"]];
    const other = "/other-checkout";
    const second = "b".repeat(40);

    yield* readAfter(observation([entry("example/renamed")]), renamed);
    expect(calls).toBe(1);

    yield* readAfter(observation([entry("example/renamed", "/checkout", sha, path, "disabled")]), []);
    expect(calls).toBe(1);

    yield* readAfter(observation([entry("example/renamed")]), renamed);
    expect(calls).toBe(1);

    yield* readAfter(observation([entry("example/renamed", "/checkout", second)]), [["example/renamed", "workflow-2"]]);
    yield* readAfter(observation([entry("example/renamed", other, second)]), [["example/renamed", "workflow-3"]]);
    yield* readAfter(observation([entry("example/renamed", other, second, ".github/workflows/other.yml")]), [["example/renamed", "workflow-4"]]);
    expect(calls).toBe(4);

    yield* readAfter(observation([entry("example/first")]), [["example/first", "workflow-5"]]);
    expect(calls).toBe(5);
    yield* readAfter(observation([]), []);
    yield* readAfter(observation([entry("example/first")]), [["example/first", "workflow-6"]]);
    expect(calls).toBe(6);
  }).pipe(Effect.provide(layer)));
});

test("saved schedules retry a missing pinned blob instead of caching its failure forever", async () => {
  let calls = 0;
  const layer = savedSchedulesPanelLayer("linux", "/snapshot.json").pipe(
    Layer.provide(FileSystem.layerNoop({ readFileString: () => Effect.succeed(observation([entry("example/recovered")])) })),
    Layer.provide(Layer.succeed(CommandRunner, {
      run: (command) => {
        if (command.argv[0] !== "git") return Effect.succeed("[]");
        calls += 1;
        return calls === 1
          ? Effect.fail(new CommandUnreachable({ reason: "missing object" }))
          : Effect.succeed("name: recovered-workflow\non:\n  schedule:\n    - cron: '0 4 * * *'\n");
      },
    })),
  );
  await Effect.runPromise(Effect.gen(function* () {
    const schedules = yield* MachineSchedules;
    const first = yield* schedules.read;
    expect(first.find((source) => source.source === "CI")?.unread.map((failure) => failure.repo)).toEqual(["example/recovered"]);
    const second = yield* schedules.read;
    expect(second.find((source) => source.source === "CI")?.unread).toEqual([]);
    expect(second.flatMap((source) => source.outcome.kind === "ok" ? source.outcome.value.map((row) => row.name) : [])).toContain("recovered-workflow");
    yield* schedules.read;
    expect(calls).toBe(2);
  }).pipe(Effect.provide(layer)));
});
