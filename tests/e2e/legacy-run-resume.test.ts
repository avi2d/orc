import { expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { unlink, writeFile } from "node:fs/promises"
import { Database } from "bun:sqlite"
import { Schema } from "effect"
import { join } from "node:path"
import { git, runOrc, withNoSandboxFixture } from "./no-sandbox-fixture"
import { Count, RunId, stripBoundaries } from "./interrupted-run-fixture"

test("orc run accepts generated check files and keeps checkpoints out of both show formats", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    await writeFile(join(repo, ".no-mistakes.yaml"), "commands:\n  lint: touch generated.txt\n")
    git(repo, ["add", ".no-mistakes.yaml"], env)
    git(repo, ["commit", "-qm", "Generate a check artifact"], env)
    const result = await runOrc(["run", "task.md", "--sandbox", "none", "--delivery", "direct-PR", "--branch", "orc/generated"], repo, env)
    expect(result.exitCode).toBe(0)
    const copy = readFileSync(join(fakeBin, "pi-cwd"), "utf8").trim()
    expect(existsSync(join(copy, "generated.txt"))).toBe(true)
    const db = new Database(join(env["ORC_HOME"] ?? "", "orc.sqlite"))
    try {
      const run = Schema.decodeUnknownSync(RunId)(db.query("SELECT id FROM runs").get())
      const count = Schema.decodeUnknownSync(Count)(db.query("SELECT COUNT(*) AS count FROM signals WHERE name = 'run-boundary-v1'").get())
      expect(count.count).toBeGreaterThan(0)
      for (const format of [[], ["--json"]]) {
        const shown = await runOrc(["show", run.id, ...format], repo, env)
        expect(shown.exitCode).toBe(0)
        expect(shown.stdout).not.toContain("run-boundary-v1")
        expect(shown.stdout).toContain("commit-count")
      }
    } finally {
      db.close()
    }
  })
}, 40_000)

test("orc run migrates clean legacy evidence instead of refusing all pre-checkpoint runs", async () => {
  await withNoSandboxFixture(async ({ repo, env }) => {
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", "orc/legacy"]
    expect((await runOrc(["run", "task.md", ...flags], repo, env)).exitCode).toBe(0)
    stripBoundaries(env)
    const retry = await runOrc(["run", ...flags], repo, env)
    expect(retry.exitCode).toBe(0)
    expect(retry.stdout).toContain("status: completed")
    const db = new Database(join(env["ORC_HOME"] ?? "", "orc.sqlite"))
    try {
      const migrated = Schema.decodeUnknownSync(Count)(db.query("SELECT COUNT(DISTINCT steps.run_id) AS count FROM steps JOIN signals ON signals.step_id = steps.id WHERE signals.name = 'run-boundary-v1'").get())
      expect(migrated.count).toBe(2)
    } finally {
      db.close()
    }
  })
}, 40_000)

test("orc run uses earlier legacy commit evidence instead of requiring the latest attempt to record a commit", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const ready = join(fakeBin, "legacy-prepare-ready")
    await writeFile(ready, "")
    await writeFile(join(repo, ".no-mistakes.yaml"), "commands:\n  prepare: test -f " + ready + "\n  lint: test -f greeting.txt\n")
    git(repo, ["commit", "-qam", "Require prepare readiness"], env)
    const branch = "orc/legacy-earlier-evidence"
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", branch]
    expect((await runOrc(["run", "task.md", ...flags], repo, env)).exitCode).toBe(0)
    const recorded = git(repo, ["rev-parse", branch], env)

    await unlink(ready)
    const failed = await runOrc(["run", ...flags], repo, env)
    expect(failed.exitCode).toBe(1)
    expect(failed.stdout).toContain("so Pi did not start")
    await writeFile(ready, "")
    stripBoundaries(env)

    const resumed = await runOrc(["run", ...flags], repo, env)
    expect(resumed.exitCode).toBe(0)
    expect(resumed.stdout).toContain("status: completed")
    expect(git(repo, ["rev-parse", branch], env)).toBe(recorded)
  })
}, 40_000)

test("orc run gives a fresh-attempt command instead of adopting an unrecorded legacy rebase", async () => {
  await withNoSandboxFixture(async ({ repo, env }) => {
    const branch = "orc/legacy-rebased"
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", branch]
    expect((await runOrc(["run", "task.md", ...flags], repo, env)).exitCode).toBe(0)
    const recorded = git(repo, ["rev-parse", branch], env)
    const base = git(repo, ["branch", "--show-current"], env)
    await writeFile(join(repo, "base-only"), "upstream\n")
    git(repo, ["add", "base-only"], env)
    git(repo, ["commit", "-qm", "Advance the base"], env)
    git(repo, ["rebase", base, branch], env)
    git(repo, ["switch", base], env)
    expect(git(repo, ["rev-parse", branch], env)).not.toBe(recorded)
    stripBoundaries(env)

    const retry = await runOrc(["run", ...flags], repo, env)
    expect(retry.exitCode).toBe(1)
    expect(retry.stderr).toContain("the branch head differs from the last recorded commit " + recorded)
    expect(retry.stderr).toContain("Start the task again as a fresh attempt: orc run <task-file> --branch <new-branch>.")
  })
}, 40_000)

test("orc run refuses a legacy branch moved beyond its recorded commit", async () => {
  await withNoSandboxFixture(async ({ repo, env }) => {
    const branch = "orc/legacy-moved"
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", branch]
    expect((await runOrc(["run", "task.md", ...flags], repo, env)).exitCode).toBe(0)
    stripBoundaries(env)
    git(repo, ["switch", branch], env)
    git(repo, ["commit", "--allow-empty", "-qm", "Move past the recorded result"], env)
    git(repo, ["switch", "-"], env)
    const retry = await runOrc(["run", ...flags], repo, env)
    expect(retry.exitCode).toBe(1)
    expect(retry.stderr).toContain("branch head differs from the last recorded commit")
    expect(retry.stderr).toContain("--branch <new-branch>")
  })
}, 40_000)

test("orc run refuses dirty legacy copies even when their commit matches", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const branch = "orc/legacy-dirty"
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", branch]
    expect((await runOrc(["run", "task.md", ...flags], repo, env)).exitCode).toBe(0)
    stripBoundaries(env)
    const copy = readFileSync(join(fakeBin, "pi-cwd"), "utf8").trim()
    git(repo, ["worktree", "add", copy, branch], env)
    await writeFile(join(copy, "unrecorded.txt"), "unrecorded")
    const retry = await runOrc(["run", ...flags], repo, env)
    expect(retry.exitCode).toBe(1)
    expect(retry.stderr).toContain("copy has uncommitted changes")
  })
}, 40_000)

test("orc run refuses legacy running steps instead of adopting their current head", async () => {
  await withNoSandboxFixture(async ({ repo, env }) => {
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", "orc/legacy-running"]
    expect((await runOrc(["run", "task.md", ...flags], repo, env)).exitCode).toBe(0)
    stripBoundaries(env)
    const db = new Database(join(env["ORC_HOME"] ?? "", "orc.sqlite"))
    try {
      db.query("UPDATE steps SET status = 'running', ended = NULL WHERE name = 'implement'").run()
    } finally {
      db.close()
    }
    const retry = await runOrc(["run", ...flags], repo, env)
    expect(retry.exitCode).toBe(1)
    expect(retry.stderr).toContain("implement step 1 has no recorded result")
  })
}, 40_000)
