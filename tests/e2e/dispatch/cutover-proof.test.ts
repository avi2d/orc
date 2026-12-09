import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { skipReason } from "../../lib/test-skips"

const proof = fileURLToPath(new URL("../../../scripts/prove-dispatch-cutover.sh", import.meta.url))

test.skipIf(process.platform === "win32")(skipReason("the proof runs under Bash on Linux and macOS", "the cutover proof refuses a Bun wrapper before it can enqueue live work", "local"), async () => {
  const root = await mkdtemp(join(tmpdir(), "orc-proof-wrapper-"))
  try {
    const wrapper = join(root, "bun")
    await writeFile(wrapper, "#!/bin/sh\nprintf 'wrapper ran\\n' >&2\nexit 41\n", { mode: 0o700 })
    for (const override of ["", wrapper]) {
      const result = Bun.spawnSync(["/bin/bash", proof, "0".repeat(40)], {
        env: { PATH: root + ":/usr/bin:/bin", BUN: override, TMPDIR: root },
        stdout: "pipe",
        stderr: "pipe"
      })
      expect(result.exitCode).toBe(2)
      expect(result.stderr.toString()).toContain("native Bun binary")
      expect(result.stderr.toString()).not.toContain("wrapper ran")
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test.skipIf(process.platform === "win32")(skipReason("the proof runs under Bash on Linux and macOS", "the cutover proof rejects a Python wrapper before it can run against a live queue", "local"), async () => {
  const root = await mkdtemp(join(tmpdir(), "orc-proof-python-wrapper-"))
  try {
    await writeFile(join(root, "python3"), "#!/bin/sh\nprintf 'wrapper ran\\n' >&2\nexit 41\n", { mode: 0o700 })
    const result = Bun.spawnSync(["/bin/bash", proof, "0".repeat(40)], {
      env: { PATH: root + ":/usr/bin:/bin", BUN: process.execPath, TMPDIR: root },
      stdout: "pipe",
      stderr: "pipe"
    })
    expect(result.exitCode).toBe(2)
    expect(result.stderr.toString()).toContain("native python3")
    expect(result.stderr.toString()).not.toContain("wrapper ran")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
