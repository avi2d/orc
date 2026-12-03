import { describe, expect, test } from "bun:test";
import { DateTime, Effect, Layer } from "effect";
import { CommandRunner, CommandUnreachable, QuotaSource, quotaBlocks, quotaSourceLayerWithMappings, type SubquoMapping } from "@avi2dg/orc-schema";
import { noOrcAccounts } from "../../lib/orc-quota";
import { quotaReadOf } from "../../lib/quota-read";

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

const read = (answer: Effect.Effect<string, CommandUnreachable>, mappings: ReadonlyArray<SubquoMapping> = []) => {
  const asked: Array<ReadonlyArray<string>> = [];
  const layer = quotaSourceLayerWithMappings(Effect.succeed(mappings)).pipe(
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

  test("carries the peer's account key for every default login without losing OpenCode Go's subquo key", () => {
    const result = read(Effect.sync(() => snapshotAt(Date.now())));
    if (result.reading.kind !== "ok") throw new Error("expected a quota report");
    expect(result.reading.value.providers.map((entry) => [entry.provider, "kind" in entry ? undefined : entry.accountKeys])).toEqual([
      ["claude", ["default"]],
      ["codex", ["codex-home"]],
      ["opencode-go", ["opencode-go", "default"]],
    ]);
  });

  test("titles an unmapped login whose subquo ID is its provider's name by the provider alone, not the name twice", () => {
    const result = read(Effect.sync(() => snapshotAt(Date.now())));
    expect(quotaBlocks(quotaReadOf(result.reading), noOrcAccounts(DateTime.nowUnsafe()), DateTime.nowUnsafe()).map((block) => block.title)).toEqual(["claude", "codex", "opencode-go"]);
  });

  test("does not give OpenCode Go the default key when another login claims it", () => {
    const result = read(Effect.sync(() => snapshotAt(Date.now())), [{ provider: "opencode-go", accountKey: "default", subquoId: "other" }]);
    if (result.reading.kind !== "ok") throw new Error("expected a quota report");
    expect(result.reading.value.providers.filter((entry) => entry.provider === "opencode-go").map((entry) => entry.accountKeys)).toEqual([
      ["opencode-go"], ["default"],
    ]);
  });

  test("keys a mapped login by its mapping, not by the native key", () => {
    const result = read(Effect.sync(() => snapshotAt(Date.now())), [{ provider: "claude", accountKey: "work", subquoId: "claude" }]);
    if (result.reading.kind !== "ok") throw new Error("expected a quota report");
    const claude = result.reading.value.providers.find((entry) => entry.provider === "claude");
    expect(claude).toMatchObject({ accountKey: "work", accountKeys: ["work"] });
  });

  test("rejects a malformed snapshot instead of reporting a quota", () => {
    const result = read(Effect.succeed("{}"));
    expect(result.reading.kind).toBe("invalid");
  });
});
