import { expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { rename, writeFile } from "node:fs/promises"
import { Database } from "bun:sqlite"
import { Schema } from "effect"
import { join } from "node:path"
import { binPath, git, runOrc, withNoSandboxFixture, writeConfig, writeScript } from "./no-sandbox-fixture"

const killGroup = (pid: number) => {
  try {
    process.kill(-pid, "SIGKILL")
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error
  }
}

test("orc run names an interrupted implement step instead of replaying edits in its copy", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const pi = join(fakeBin, "pi")
    const trace = join(fakeBin, "trace")
    await rename(pi, pi + "-fixture")
    await writeScript(pi, [
      'if [ "$1" != -p ]; then exec "$0-fixture" "$@"; fi',
      'if test -f "$TRACE"; then printf replay >> "$TRACE"; exit 42; fi',
      'printf edits > task-output',
      'printf edited > "$TRACE.pending" && mv "$TRACE.pending" "$TRACE"',
      'while :; do sleep 1; done'
    ])
    const branch = "orc/interrupted"
    const flags = ["--sandbox", "none", "--branch", branch]
    const processEnv = { ...env, TRACE: trace }
    const child = Bun.spawn([process.execPath, binPath, "run", "task.md", ...flags], {
      cwd: repo, env: processEnv, stdout: "ignore", stderr: "ignore", detached: true
    })
    try {
      const deadline = Date.now() + 20_000
      while (!existsSync(trace) && child.exitCode === null && Date.now() < deadline) await Bun.sleep(25)
      expect(readFileSync(trace, "utf8")).toBe("edited")
      killGroup(child.pid)
      await child.exited
      const retry = await runOrc(["run", ...flags], repo, processEnv)
      expect(retry.exitCode).toBe(1)
      expect(retry.stderr).toMatch(/cannot resume .+: implement step 1 has no recorded result/)
      expect(readFileSync(trace, "utf8")).toBe("edited")
      expect(git(repo, ["worktree", "list", "--porcelain"], env)).toContain("branch refs/heads/" + branch)
    } finally {
      killGroup(child.pid)
      await child.exited
    }
  })
}, 40_000)

const interceptGit = async (fakeBin: string, lines: ReadonlyArray<string>) => {
  const realGit = Bun.which("git")
  if (realGit === null) throw new Error("git is not on PATH")
  await writeScript(join(fakeBin, "git"), [...lines, "exec '" + realGit.replace(/'/g, "'\\''") + "' \"$@\""])
}

test("orc run releases a clean copy after setup fails before publishing an attempt", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const ready = join(fakeBin, "git-ready")
    await interceptGit(fakeBin, [
      'if [ "$1" = config ] && [ "$2" = --file ] && [ "$4" = --replace-all ] && [ ! -f "' + ready + '" ]; then exit 17; fi'
    ])
    const branch = "orc/setup-retry"
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", branch]
    const failed = await runOrc(["run", "task.md", ...flags], repo, env)
    expect(failed.exitCode).toBe(1)
    expect(failed.stderr).toContain("write the agent's git config")
    expect(git(repo, ["worktree", "list", "--porcelain"], env)).not.toContain("branch refs/heads/" + branch)
    await writeFile(ready, "ready")
    const retry = await runOrc(["run", "task.md", ...flags], repo, env)
    expect(retry.exitCode).toBe(0)
  })
}, 40_000)

test("orc run retries a caught fetch failure instead of treating it as interrupted agent work", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const ready = join(fakeBin, "fetch-ready")
    await interceptGit(fakeBin, [
      'if [ "$1" = fetch ] && [ ! -f "' + ready + '" ]; then echo unavailable >&2; exit 17; fi'
    ])
    const flags = ["--sandbox", "none", "--branch", "orc/fetch-retry"]
    const first = await runOrc(["run", "task.md", ...flags], repo, env)
    expect(first.exitCode).toBe(1)
    expect(first.stdout).toContain("cannot fetch origin before delivery")
    await writeFile(ready, "ready")
    const retry = await runOrc(["run", ...flags], repo, env)
    expect(retry.exitCode).toBe(0)
  })
}, 40_000)

test("orc run does not repeat a failed PR creation whose remote result is unknown", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const calls = join(fakeBin, "create-calls")
    await writeScript(join(fakeBin, "gh"), [
      'if [ "$1 $2" = "pr list" ]; then exit 0; fi',
      'if [ "$1 $2" = "pr create" ]; then echo create >> "' + calls + '"; exit 17; fi',
      "exit 2"
    ])
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", "orc/unknown-pr"]
    const first = await runOrc(["run", "task.md", ...flags], repo, env)
    expect(first.exitCode).toBe(1)
    expect(first.stdout).toContain("gh pr create")
    const retry = await runOrc(["run", ...flags], repo, env)
    expect(retry.exitCode).toBe(1)
    expect(retry.stderr).toContain("pr step 1 has no recorded result")
    expect(readFileSync(calls, "utf8")).toBe("create\n")
  })
}, 40_000)

test("orc run does not replay agent commits when collecting their result fails", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    await interceptGit(fakeBin, [
      'if [ "$1" = rev-list ] && [ "$2" = --reverse ]; then echo unavailable >&2; exit 17; fi'
    ])
    const flags = ["--sandbox", "none", "--branch", "orc/unknown-result"]
    const first = await runOrc(["run", "task.md", ...flags], repo, env)
    expect(first.exitCode).toBe(1)
    expect(first.stdout).toContain("cannot list the commits made")
    const head = git(repo, ["rev-parse", "refs/heads/orc/unknown-result"], env)
    const retry = await runOrc(["run", ...flags], repo, env)
    expect(retry.exitCode).toBe(1)
    expect(retry.stderr).toContain("implement step 1 has no recorded result")
    expect(git(repo, ["rev-parse", "refs/heads/orc/unknown-result"], env)).toBe(head)
  })
}, 40_000)

const RunId = Schema.Struct({ id: Schema.String })
const Count = Schema.Struct({ count: Schema.Int })

const stripBoundaries = (env: Record<string, string>) => {
  const db = new Database(join(env["ORC_HOME"] ?? "", "orc.sqlite"))
  try {
    db.query("DELETE FROM signals WHERE name = ?").run("run-boundary-v1")
  } finally {
    db.close()
  }
}

test("orc run retries a recorded failure on the same commit but not after the branch moves", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const pi = join(fakeBin, "pi")
    const trace = join(fakeBin, "trace")
    await rename(pi, pi + "-fixture")
    await writeScript(pi, [
      'if [ "$1" != -p ]; then exec "$0-fixture" "$@"; fi',
      'printf "called\\n" >> "$TRACE"',
      "exit 3"
    ])
    const branch = "orc/recorded-failure"
    const flags = ["--sandbox", "none", "--branch", branch]
    const processEnv = { ...env, TRACE: trace }
    const first = await runOrc(["run", "task.md", ...flags], repo, processEnv)
    expect(first.stdout).toContain("Pi exited with code 3")
    const verified = await runOrc(["run", ...flags], repo, processEnv)
    expect(verified.stdout).toContain("Pi exited with code 3")
    expect(readFileSync(trace, "utf8")).toBe("called\ncalled\n")

    git(repo, ["switch", branch], env)
    git(repo, ["commit", "--allow-empty", "-qm", "Change the result commit"], env)
    git(repo, ["switch", "-"], env)

    const mismatch = await runOrc(["run", ...flags], repo, processEnv)
    expect(mismatch.exitCode).toBe(1)
    expect(mismatch.stderr).toContain("no longer matches the result of implement step 1")
    expect(readFileSync(trace, "utf8")).toBe("called\ncalled\n")
  })
}, 40_000)

test("orc run retries an unchanged prepare failure instead of stranding the branch", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const ready = join(fakeBin, "ready")
    await writeFile(join(repo, ".no-mistakes.yaml"), "commands:\n  prepare: test -f " + ready + "\n  lint: test -f greeting.txt\n")
    git(repo, ["add", ".no-mistakes.yaml"], env)
    git(repo, ["commit", "-qm", "Require prepare readiness"], env)
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", "orc/prepare-retry"]
    const failed = await runOrc(["run", "task.md", ...flags], repo, env)
    expect(failed.exitCode).toBe(1)
    expect(failed.stdout).toContain("so Pi did not start")
    expect(existsSync(join(fakeBin, "pi-cwd"))).toBe(false)
    await writeFile(ready, "ready")
    const retry = await runOrc(["run", ...flags], repo, env)
    expect(retry.exitCode).toBe(0)
    expect(retry.stdout).toContain("status: completed")
  })
}, 40_000)

test("orc run accepts a user branch but refuses another home's recorded ownership", async () => {
  await withNoSandboxFixture(async ({ repo, env }) => {
    const branch = "orc/user-branch"
    git(repo, ["branch", branch], env)
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", branch]
    const first = await runOrc(["run", "task.md", ...flags], repo, env)
    expect(first.exitCode).toBe(0)
    const foreign = { ...env, ORC_HOME: join(repo, "..", "other-orc-home") }
    await writeConfig(foreign, {})
    const retry = await runOrc(["run", "task.md", ...flags], repo, foreign)
    expect(retry.exitCode).toBe(1)
    expect(retry.stderr).toContain("belongs to another orc home")
  })
}, 40_000)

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
