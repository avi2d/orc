import { describe, expect, test } from "bun:test";
import { Effect, Layer } from "effect";
import { CommandRunner, CommandUnreachable, QuotaSource, quotaSourceLayerWithMappings } from "@avi2dg/orc-schema";

const snapshotAt = (at: number): string => JSON.stringify({
  version: "subquo.v1",
  writtenAt: new Date(at).toISOString(),
  accounts: ["claude", "codex", "opencode-go"].map((provider) => ({
    id: provider,
    provider,
    observation: {
      status: "fresh",
      observedAt: new Date(at).toISOString(),
      validUntil: new Date(at + 120_000).toISOString(),
      source: "provider",
      windows: [{ id: "weekly", scope: "all", percentLeft: 62, resetsAt: new Date(at + 86_400_000).toISOString() }],
    },
  })),
});

const read = (answer: Effect.Effect<string, CommandUnreachable>) => {
  const asked: Array<ReadonlyArray<string>> = [];
  const layer = quotaSourceLayerWithMappings(Effect.succeed([])).pipe(
    Layer.provide(Layer.succeed(CommandRunner, {
      run: (command) => {
        asked.push(command.argv);
        return answer;
      },
    })),
  );
  const reading = Effect.runSync(Effect.flatMap(QuotaSource, (source) => source.read(["claude", "codex", "opencode-go"])).pipe(Effect.provide(layer)));
  return { reading, asked };
};

describe("the subquo quota source", () => {
  test("reads all providers from subquo without running quota-axi", () => {
    const result = read(Effect.sync(() => snapshotAt(Date.now())));
    expect(result.asked).toEqual([["subquo", "read", "--json"]]);
    if (result.reading.kind !== "ok") throw new Error("expected a quota report");
    expect(result.reading.value.providers.map((entry) => entry.provider)).toEqual(["claude", "codex", "opencode-go"]);
    for (const entry of result.reading.value.providers) {
      if ("kind" in entry) throw new Error("expected a fresh account");
      expect(entry.windows.map((window) => "percentRemaining" in window ? window.percentRemaining : undefined)).toEqual([62]);
    }
  });

  test("reports a failed subquo command instead of using quota-axi", () => {
    const result = read(Effect.fail(new CommandUnreachable({ reason: "subquo unavailable" })));
    expect(result.asked).toEqual([["subquo", "read", "--json"]]);
    expect(result.reading.kind).toBe("unreachable");
    if (result.reading.kind === "unreachable") expect(result.reading.reason).toBe("subquo unavailable");
  });

  test("reports an expired snapshot instead of using its old percentage", () => {
    const result = read(Effect.succeed(snapshotAt(Date.now() - 180_000)));
    if (result.reading.kind !== "ok") throw new Error("expected a quota report");
    const codex = result.reading.value.providers.find((entry) => entry.provider === "codex");
    expect(codex).toMatchObject({ kind: "unreachable", reason: "subquo reading for codex expired" });
  });

  test("rejects a malformed snapshot instead of reporting a quota", () => {
    const result = read(Effect.succeed("{}"));
    expect(result.reading.kind).toBe("invalid");
  });
});
