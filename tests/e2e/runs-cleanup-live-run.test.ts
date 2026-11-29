import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Database } from "bun:sqlite"
import { runOrc, withNoSandboxFixture, writeScript } from "./no-sandbox-fixture"

const runningRows = (orcHome: string): ReadonlyArray<string> => {
  const file = join(orcHome, "orc.sqlite")
  if (!existsSync(file)) return []
  const db = new Database(file, { readonly: true })
  try {
    return db.query("SELECT id FROM runs WHERE status = 'running'").all().flatMap((row) =>
      typeof row === "object" && row !== null && "id" in row && typeof row.id === "string" ? [row.id] : [])
  } finally {
    db.close()
  }
}

const waitFor = async (probe: () => string | null, what: string): Promise<string> => {
  const end = Date.now() + 30_000
  while (Date.now() < end) {
    const found = probe()
    if (found !== null) return found
    await Bun.sleep(20)
  }
  throw new Error("timed out waiting for " + what)
}

test("cleanup preview refuses like --apply while a direct orc run holds the Orc home, instead of listing the live run as a stale record", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const orcHome = env["ORC_HOME"] ?? ""
    const started = join(fakeBin, "pi-started")
    const release = join(fakeBin, "pi-release")
    const piFile = join(fakeBin, "pi")
    const pi = await readFile(piFile, "utf8")
    await writeFile(piFile, pi.replace("echo hello > greeting.txt", "touch '" + started + "'\nwhile [ ! -f '" + release + "' ]; do sleep 0.05; done\necho hello > greeting.txt"))
    const cleanupBin = join(fakeBin, "cleanup-bin")
    await mkdir(cleanupBin)
    await writeScript(join(cleanupBin, "pueue"), ["case \"$*\" in", "  \"status --json\") echo '{\"tasks\":{}}' ;;", "  *) exit 9 ;;", "esac"])
    const cleanupEnv = { ...env, PATH: cleanupBin + ":" + (env["PATH"] ?? "") }
    const run = runOrc(["run", "task.md", "--branch", "orc/live-cleanup", "--sandbox", "none"], repo, env)
    try {
      const liveId = await waitFor(() => existsSync(started) ? runningRows(orcHome)[0] ?? null : null, "the run to reach Pi with its row running")
      const preview = await runOrc(["runs", "cleanup"], repo, cleanupEnv)
      const applied = await runOrc(["runs", "cleanup", "--apply"], repo, cleanupEnv)
      expect(applied.exitCode).not.toBe(0)
      expect(applied.stderr).toContain("orc runs cleanup: a run, queue submission, or another cleanup is active in this Orc home")
      expect({ exitCode: preview.exitCode, stderr: preview.stderr }).toEqual({ exitCode: applied.exitCode, stderr: applied.stderr })
      expect(preview.stdout).not.toContain(liveId)
      expect(runningRows(orcHome)).toEqual([liveId])
    } finally {
      await writeFile(release, "")
      const finished = await run
      expect({ exitCode: finished.exitCode, output: finished.exitCode === 0 ? "" : finished.stdout + finished.stderr }).toEqual({ exitCode: 0, output: "" })
    }
  })
}, 120_000)
