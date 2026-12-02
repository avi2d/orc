import { expect, test } from "bun:test"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const launcher = join(import.meta.dir, "..", "..", "..", "packages", "herdr-app", "scripts", "with-scratch-app-linux.sh")

for (const value of ["0", "1801", "-1", "1.5", "999999999999999999999999"]) {
  for (const setting of ["flag", "environment"]) {
    test(`rejects ${setting} timeout ${value} instead of bypassing the command limit`, async () => {
      const root = await mkdtemp(join(tmpdir(), "orc-scratch-linux-"))
      const output = join(root, "output")
      try {
        const child = Bun.spawn([
          launcher, "--output", output,
          ...(setting === "flag" ? ["--timeout", value] : []),
          "--", "true"
        ], {
          env: { ...process.env, PATH: "", SCRATCH_APP_TIMEOUT: setting === "environment" ? value : "600" },
          stdout: "pipe",
          stderr: "pipe"
        })
        const stderr = await new Response(child.stderr).text()
        expect(await child.exited).toBe(1)
        expect(stderr).toContain("Give the command timeout as whole seconds from 1 to 1800.")
        expect(await readdir(root)).toEqual([])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    })
  }
}
