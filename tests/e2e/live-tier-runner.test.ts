import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const script = Bun.fileURLToPath(new URL("../../scripts/check-live-tier.ts", import.meta.url))
const runner = Bun.fileURLToPath(import.meta.resolve("@avi2dg/checks/testing/test.ts"))
const skips = import.meta.resolve("@avi2dg/checks/scripts/test-skips.ts")

const withFixture = async (source: string, use: (root: string) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "orc-live-tier-"))
  try {
    await mkdir(join(root, "tests/live"), { recursive: true })
    await writeFile(join(root, "package.json"), JSON.stringify({
      type: "module",
      scripts: { "test:live": "bun " + JSON.stringify(runner) + " --tier=live --parallel=1" }
    }))
    await writeFile(join(root, "bunfig.toml"), '[test]\npathIgnorePatterns = ["**/tests/live/**"]\n')
    await writeFile(join(root, "tests/live/probe.test.ts"), source)
    await use(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

const run = (root: string) => Bun.spawnSync([process.execPath, script], {
  cwd: root,
  env: { ...Bun.env, CI: "true" },
  stdout: "pipe",
  stderr: "pipe",
  timeout: 10_000
})

const passing = 'import { expect, test } from "bun:test"\ntest("runs", () => expect(2 + 2).toBe(4))\n'

test("rejects a missing live tier instead of accepting a stale successful report", async () => {
  await withFixture(passing, async (root) => {
    const first = run(root)
    expect({ code: first.exitCode, stderr: first.stderr.toString() }).toMatchObject({ code: 0 })
    expect(await Bun.file(join(root, "artifacts/sandbox-live.xml")).exists()).toBe(true)
    await rm(join(root, "tests/live/probe.test.ts"))
    expect(run(root).exitCode).not.toBe(0)
    expect(await Bun.file(join(root, "artifacts/sandbox-live.xml")).exists()).toBe(false)
  })
}, 30_000)

test("does not reject a passing live test as a stale local-only skip", async () => {
  await withFixture([
    'import { expect, test } from "bun:test"',
    "import { skipReason } from " + JSON.stringify(skips),
    'test.skipIf(false)(skipReason("needs a local tool", "runs with the CI tool installed", "local"), () => expect(2 + 2).toBe(4))'
  ].join("\n"), async (root) => {
    const result = run(root)
    expect({ code: result.exitCode, stderr: result.stderr.toString() }).toMatchObject({ code: 0 })
  })
}, 15_000)

test("rejects a live test that skips in CI under a local-only declaration", async () => {
  await withFixture([
    'import { test } from "bun:test"',
    "import { skipReason } from " + JSON.stringify(skips),
    'test.skipIf(true)(skipReason("needs a local tool", "must run in CI", "local"), () => {})'
  ].join("\n"), async (root) => {
    const result = run(root)
    expect(result.exitCode).not.toBe(0)
    expect(result.stderr.toString()).toContain("1 skipped test(s) undeclared")
  })
}, 15_000)

test("does not accept a report from a failed live test", async () => {
  await withFixture('import { expect, test } from "bun:test"\ntest("fails", () => expect(2 + 2).toBe(5))\n', async (root) => {
    expect(run(root).exitCode).not.toBe(0)
  })
}, 15_000)
