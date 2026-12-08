import { expect, test } from "bun:test"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { rm, unlink, writeFile } from "node:fs/promises"
import { Database } from "bun:sqlite"
import { Schema } from "effect"
import { join } from "node:path"
import { binPath, git, runOrc, withNoSandboxFixture, writeScript } from "./no-sandbox-fixture"
import { Count, interceptGit, stripBoundaries, stubPi } from "./interrupted-run-fixture"

const killGroup = (pid: number) => {
  try {
    process.kill(-pid, "SIGKILL")
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error
  }
}

test("orc run names an interrupted implement step instead of replaying edits in its copy", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const trace = join(fakeBin, "trace")
    await stubPi(fakeBin, [
      'if test -f "$TRACE"; then printf replay >> "$TRACE"; exit 42; fi',
      'printf edits > task-output',
      'printf edited > "$TRACE.pending" && mv "$TRACE.pending" "$TRACE"',
      'while :; do sleep 1; done'
    ])
    const branch = "orc/interrupted"
    const flags = ["--sandbox", "none", "--branch", branch]
    const child = Bun.spawn([process.execPath, binPath, "run", "task.md", ...flags], {
      cwd: repo, env, stdout: "ignore", stderr: "ignore", detached: true
    })
    try {
      const deadline = Date.now() + 20_000
      while (!existsSync(trace) && child.exitCode === null && Date.now() < deadline) await Bun.sleep(25)
      expect(readFileSync(trace, "utf8")).toBe("edited")
      killGroup(child.pid)
      await child.exited
      const retry = await runOrc(["run", ...flags], repo, env)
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

const expectMovedCopyRefused = async (repo: string, flags: ReadonlyArray<string>, env: Record<string, string>) => {
  const retry = await runOrc(["run", ...flags], repo, env)
  expect(retry.exitCode).toBe(1)
  expect(retry.stderr).toContain("copy or commit no longer matches")
}

const attemptFolders = (home: string) => {
  const runs = join(home, "runs")
  return existsSync(runs) ? readdirSync(runs) : []
}

for (const kind of ["ship", "scout"]) {
  test("orc run leaves no orphan evidence after early or agent setup refusals for " + kind, async () => {
    await withNoSandboxFixture(async ({ repo, env }) => {
      const flags = ["--sandbox", "none", "--kind", kind, "--branch", "orc/unpublished"]
      const early = await runOrc(["run", "task.md", ...flags, "--instructions", "missing.md"], repo, env)
      expect(early.exitCode).toBe(1)
      expect(early.stderr).toContain("found no instructions file")
      expect(attemptFolders(env["ORC_HOME"] ?? "")).toEqual([])

      const setup = await runOrc(["run", "task.md", ...flags, "--implementer-model", "acme-go/missing-model"], repo, env)
      expect(setup.exitCode).toBe(1)
      expect(setup.stderr).toContain("missing-model")
      expect(attemptFolders(env["ORC_HOME"] ?? "")).toEqual([])
      const db = new Database(join(env["ORC_HOME"] ?? "", "orc.sqlite"))
      try {
        expect(Schema.decodeUnknownSync(Count)(db.query("SELECT COUNT(*) AS count FROM runs").get()).count).toBe(0)
      } finally {
        db.close()
      }
    })
  }, 40_000)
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
    expect(attemptFolders(env["ORC_HOME"] ?? "")).toEqual([])
    await writeFile(ready, "ready")
    const retry = await runOrc(["run", "task.md", ...flags], repo, env)
    expect(retry.exitCode).toBe(0)
    expect(attemptFolders(env["ORC_HOME"] ?? "")).toHaveLength(1)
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

for (const mode of ["checkpoint", "legacy"]) {
  test("orc run recovers a missing clean " + mode + " copy instead of rejecting its prunable registration", async () => {
    await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
      const branch = "orc/missing-" + mode
      const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", branch]
      expect((await runOrc(["run", "task.md", ...flags], repo, env)).exitCode).toBe(0)
      const head = git(repo, ["rev-parse", branch], env)
      const copy = readFileSync(join(fakeBin, "pi-cwd"), "utf8").trim()
      git(repo, ["worktree", "add", copy, branch], env)
      await rm(copy, { recursive: true })
      expect(git(repo, ["worktree", "list", "--porcelain"], env)).toContain("prunable")
      if (mode === "legacy") stripBoundaries(env)

      const retry = await runOrc(["run", ...flags], repo, env)
      expect(retry.exitCode).toBe(0)
      expect(retry.stdout).toContain("status: completed")
      expect(git(repo, ["rev-parse", branch], env)).toBe(head)
    })
  }, 40_000)
}

test("orc run refuses a lost dirty checkpoint instead of accepting its unchanged branch head", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    await writeFile(join(repo, ".no-mistakes.yaml"), "commands:\n  lint: touch generated.txt\n")
    git(repo, ["commit", "-qam", "Generate an uncommitted check artifact"], env)
    const branch = "orc/missing-dirty"
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", branch]
    expect((await runOrc(["run", "task.md", ...flags], repo, env)).exitCode).toBe(0)
    const head = git(repo, ["rev-parse", branch], env)
    const copy = readFileSync(join(fakeBin, "pi-cwd"), "utf8").trim()
    expect(existsSync(join(copy, "generated.txt"))).toBe(true)
    await rm(copy, { recursive: true })
    expect(git(repo, ["worktree", "list", "--porcelain"], env)).toContain("prunable")

    await expectMovedCopyRefused(repo, flags, env)
    expect(git(repo, ["rev-parse", branch], env)).toBe(head)
  })
}, 40_000)

test("orc run refuses a different live prunable copy instead of adopting its branch head", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const branch = "orc/live-prunable"
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", branch]
    expect((await runOrc(["run", "task.md", ...flags], repo, env)).exitCode).toBe(0)
    const copy = join(fakeBin, "live-copy")
    git(repo, ["worktree", "add", copy, branch], env)
    await unlink(join(copy, ".git"))
    expect(git(repo, ["worktree", "list", "--porcelain"], env)).toContain("prunable")

    await expectMovedCopyRefused(repo, flags, env)
    expect(existsSync(join(copy, "greeting.txt"))).toBe(true)
    expect(git(repo, ["worktree", "list", "--porcelain"], env)).toContain(copy)
  })
}, 40_000)
