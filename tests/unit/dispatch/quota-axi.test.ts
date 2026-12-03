import { describe, expect, test } from "bun:test";
import { assessQuota } from "../../../packages/run/src/widgets/beat/quota";

describe("quota command documents", () => {
  test("rejects a quota-axi document instead of using its provider readings", () => {
    const reading = assessQuota(
      { schemaVersion: 6, providers: [{ provider: "codex", windows: [] }] },
      { command: ["quota-axi", "--full", "--json"], accounts: [{ name: "codex" }], floorPercent: 15 },
    );
    expect(reading.kind).toBe("unread");
    if (reading.kind === "unread") expect(reading.cause).toBe("schema");
  });
});
