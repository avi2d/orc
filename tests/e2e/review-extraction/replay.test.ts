import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

test("receipt replay does not score a missed defect as clean or an incomplete review as complete", async () => {
  const dir = await mkdtemp(join(tmpdir(), "review-replay-"))
  try {
    const scratch = join(dir, "replay")
    const command = Bun.spawnSync([
      process.execPath, "--no-env-file", join(import.meta.dir, "compare.ts"), "replay", "receipts", scratch
    ])
    if (command.exitCode !== 0) throw new Error(command.stderr.toString())
    const rows = command.stdout.toString().split("\n").filter((line) => line.startsWith("| "))
      .slice(2).map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()))
    expect(rows.map((row) => row[0])).toEqual([
      "seeded-wrong-total", "seeded-missing-unit", "clean-explicit-string", "clean-commutative-total"
    ])
    expect(rows.map((row) => row.slice(-2))).toEqual([
      ["1/0/0", "0/1/1"],
      ["unscored (Incomplete)", "1/0/0"],
      ["0/0/0", "0/0/0"],
      ["0/1/0", "0/0/0"]
    ])
    const legacy: unknown = await Bun.file(join(scratch, "seeded-missing-unit", "legacy.json")).json()
    expect(legacy).toMatchObject({
      status: "Incomplete",
      slots: [
        { slot: "otherFamily", attempts: 1 },
        { slot: "sameFamily", attempts: 2 }
      ],
      findings: [{ file: "receipt.mjs", topic: "missing-unit" }]
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 60_000)
