import { expect, test } from "bun:test"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const launcher = join(import.meta.dir, "..", "..", "..", "packages", "herdr-app", "scripts", "with-scratch-app-linux.sh")
const timeoutError = "Give the command timeout as whole seconds from 1 to 1800."

const checkTimeout = async (setting: "flag" | "environment", value: string, expectedError: string): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "orc-scratch-linux-"))
  try {
    const child = Bun.spawn([
      launcher, "--output", join(root, "output"),
      ...(setting === "flag" ? ["--timeout", value] : []),
      "--", "true"
    ], {
      env: { ...process.env, PATH: "", SCRATCH_APP_TIMEOUT: setting === "environment" ? value : "600" },
      stdout: "pipe",
      stderr: "pipe"
    })
    const stderr = await new Response(child.stderr).text()
    expect(await child.exited).toBe(1)
    expect(stderr).toContain(expectedError)
    expect(await readdir(root)).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

for (const value of ["0", "1801", "-1", "1.5", "999999999999999999999999"]) {
  for (const setting of ["flag", "environment"] as const) {
    test(`rejects ${setting} timeout ${value} instead of bypassing the command limit`, async () => {
      await checkTimeout(setting, value, timeoutError)
    })
  }
}

for (const value of ["1", "600", "1800"]) {
  for (const setting of ["flag", "environment"] as const) {
    test(`accepts ${setting} timeout ${value} instead of rejecting a valid whole number`, async () => {
      await checkTimeout(setting, value, "This launcher needs x86-64 Linux, including WSL2.")
    })
  }
}
