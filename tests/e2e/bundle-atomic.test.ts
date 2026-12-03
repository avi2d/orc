import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

test("a bundle in progress does not truncate an agent file another Orc process is reading", async () => {
  const root = await mkdtemp(join(tmpdir(), "orc-bundle-atomic-"))
  const run = join(root, "packages/run")
  const dist = join(run, "dist")
  await mkdir(join(run, "scripts"), { recursive: true })
  await mkdir(dist)
  await symlink(new URL("../../node_modules", import.meta.url).pathname, join(root, "node_modules"), "dir")
  await copyFile(new URL("../../packages/run/scripts/bundle.ts", import.meta.url), join(run, "scripts/bundle.ts"))
  await writeFile(join(dist, "fixer.md"), "complete prior agent")
  await writeFile(join(root, "fixture.ts"), [
    'import { existsSync } from "node:fs"',
    'import { mkdir, writeFile } from "node:fs/promises"',
    'import { join } from "node:path"',
    'Object.defineProperty(Bun, "build", { value: async ({ outdir }) => {',
    '  await mkdir(outdir, { recursive: true })',
    '  await writeFile(join(outdir, "fixer.md"), "")',
    '  await writeFile("ready", "")',
    '  while (!existsSync("release")) await Bun.sleep(10)',
    '  await writeFile(join(outdir, "fixer.md"), "complete next agent")',
    '  return { success: true, logs: [] }',
    '} })',
    'await import("./packages/run/scripts/bundle.ts")'
  ].join("\n"))
  const child = Bun.spawn([process.execPath, "fixture.ts"], { cwd: root, stdout: "pipe", stderr: "pipe" })
  try {
    const deadline = Date.now() + 10_000
    while (!existsSync(join(root, "ready")) && Date.now() < deadline) await Bun.sleep(10)
    expect(existsSync(join(root, "ready"))).toBe(true)
    expect(await readFile(join(dist, "fixer.md"), "utf8")).toBe("complete prior agent")
    await writeFile(join(root, "release"), "")
    expect(await child.exited).toBe(0)
    expect(await readFile(join(dist, "fixer.md"), "utf8")).toBe("complete next agent")
  } finally {
    await writeFile(join(root, "release"), "")
    await child.exited
    await rm(root, { recursive: true, force: true })
  }
}, 20_000)
