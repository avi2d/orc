import { expect, test } from "bun:test"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { rename, rm, unlink, writeFile } from "node:fs/promises"
import { Database } from "bun:sqlite"
import { Schema } from "effect"
import { join } from "node:path"
import { binPath, git, keyedProvider, loginProvider, runOrc, withNoSandboxFixture, writeConfig, writeScript } from "./no-sandbox-fixture"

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

const stubPi = async (fakeBin: string, lines: ReadonlyArray<string>) => {
  const pi = join(fakeBin, "pi")
  await rename(pi, pi + "-fixture")
  await writeScript(pi, ['if [ "$1" != -p ]; then exec "$0-fixture" "$@"; fi', ...lines])
}

const expectMovedCopyRefused = async (repo: string, flags: ReadonlyArray<string>, env: Record<string, string>) => {
  const retry = await runOrc(["run", ...flags], repo, env)
  expect(retry.exitCode).toBe(1)
  expect(retry.stderr).toContain("copy or commit no longer matches")
}

const interceptGit = async (fakeBin: string, lines: ReadonlyArray<string>) => {
  const realGit = Bun.which("git")
  if (realGit === null) throw new Error("git is not on PATH")
  await writeScript(join(fakeBin, "git"), [...lines, "exec '" + realGit.replace(/'/g, "'\\''") + "' \"$@\""])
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

test("orc run retries a recorded failure on the same commit but not after the branch moves", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const trace = join(fakeBin, "trace")
    await stubPi(fakeBin, [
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
    const common = git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"], env)
    const hash = new Bun.CryptoHasher("sha256").update(branch).digest("hex")
    expect(retry.stderr).toContain("belongs to another orc home at " + env["ORC_HOME"])
    expect(retry.stderr).toContain(join(common, "orc-run-" + hash + ".lock.owner"))
  })
}, 40_000)

test("orc run transfers a deleted branch instead of keeping a foreign home claim forever", async () => {
  await withNoSandboxFixture(async ({ repo, env }) => {
    const branch = "orc/deleted-owner"
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", branch]
    expect((await runOrc(["run", "task.md", ...flags], repo, env)).exitCode).toBe(0)
    git(repo, ["branch", "-D", branch], env)
    git(repo, ["push", "origin", "--delete", branch], env)
    const foreign = { ...env, ORC_HOME: join(repo, "..", "other-orc-home") }
    await writeConfig(foreign, { providers: [loginProvider, keyedProvider], models: { implementer: "acme-go/coder-1", fixer: "acme-go/coder-1" } })
    const retry = await runOrc(["run", "task.md", ...flags], repo, foreign)
    expect(retry.exitCode).toBe(0)
    const refused = await runOrc(["run", "task.md", ...flags], repo, env)
    expect(refused.exitCode).toBe(1)
    expect(refused.stderr).toContain("belongs to another orc home at " + foreign.ORC_HOME)
  })
}, 40_000)

test("orc run does not mistake a Git read failure for a deleted foreign branch", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const branch = "orc/unknown-owner"
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", branch]
    expect((await runOrc(["run", "task.md", ...flags], repo, env)).exitCode).toBe(0)
    await interceptGit(fakeBin, [
      'if [ "$1 $2 $3 $4" = "rev-parse --verify --quiet refs/heads/' + branch + '" ]; then echo unavailable >&2; exit 17; fi'
    ])
    const foreign = { ...env, ORC_HOME: join(repo, "..", "other-orc-home") }
    await writeConfig(foreign, {})
    const refused = await runOrc(["run", "task.md", ...flags], repo, foreign)
    expect(refused.exitCode).toBe(1)
    expect(refused.stderr).toContain("cannot read branch " + branch)
  })
}, 40_000)

test("orc run accepts BOM text inputs instead of rejecting the decoded agent copies", async () => {
  await withNoSandboxFixture(async ({ repo, env }) => {
    await writeFile(join(repo, "task.md"), "\uFEFFCreate greeting.txt.\n")
    await writeFile(join(repo, "instructions.md"), "\uFEFFUse the existing project.\n")
    git(repo, ["add", "task.md", "instructions.md"], env)
    git(repo, ["commit", "-qm", "Use UTF-8 BOM inputs"], env)
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", "orc/bom", "--instructions", "instructions.md"]
    expect((await runOrc(["run", "task.md", ...flags], repo, env)).exitCode).toBe(0)
    expect((await runOrc(["run", ...flags], repo, env)).exitCode).toBe(0)
  })
}, 40_000)

test("orc run retries a local PR-head failure instead of stranding the branch", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const ready = join(fakeBin, "pr-head-ready")
    await interceptGit(fakeBin, [
      'if [ "$1 $2 $3" = "log -1 --format=%H%n%s" ] && [ ! -f "' + ready + '" ]; then exit 17; fi'
    ])
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", "orc/local-pr"]
    const first = await runOrc(["run", "task.md", ...flags], repo, env)
    expect(first.exitCode).toBe(1)
    expect(first.stdout).toContain("cannot read the PR head")
    expect(existsSync(join(fakeBin, "gh-calls"))).toBe(false)
    await writeFile(ready, "ready")
    expect((await runOrc(["run", ...flags], repo, env)).exitCode).toBe(0)
  })
}, 40_000)

for (const failure of ["stale", "fetch", "conflict", "push"] as const) {
  test("orc run " + (failure === "push" ? "blocks an unknown rebase push instead of repeating it" : "retries a settled " + failure + " rebase refusal instead of stranding the PR"), async () => {
    await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
      const base = git(repo, ["branch", "--show-current"], env)
      const branch = "orc/rebase-" + failure
      git(repo, ["switch", "-c", branch], env)
      await writeFile(join(repo, "task.md"), "The branch task.\n")
      git(repo, ["commit", "-qam", "Change the branch task"], env)
      const head = git(repo, ["rev-parse", "HEAD"], env)
      git(repo, ["push", "origin", branch], env)
      git(repo, ["switch", base], env)
      if (failure === "conflict") {
        await writeFile(join(repo, "task.md"), "The base task.\n")
        git(repo, ["commit", "-qam", "Change the base task"], env)
        git(repo, ["push", "origin", base], env)
      }
      const ready = join(fakeBin, "rebase-ready")
      await interceptGit(fakeBin, [
        'if [ "$1" = ' + failure + ' ] && [ ! -f "' + ready + '" ]; then echo unavailable >&2; exit 17; fi'
      ])
      const dispatch = (observed: string) => ({
        ...env,
        ORC_DISPATCH_REBASE: JSON.stringify({ head: observed, pr: "https://github.com/o/r/pull/7", at: "2026-12-08T00:00:00Z" })
      })
      const flags = ["--sandbox", "none", "--branch", branch]
      const first = await runOrc(["run", "task.md", ...flags], repo, dispatch(failure === "stale" ? "0".repeat(40) : head))
      expect(first.exitCode).toBe(1)
      const reason = {
        stale: "local head differs from the observed PR head",
        fetch: "cannot fetch origin before delivery",
        conflict: "cannot rebase " + branch + " onto",
        push: "cannot push rebased " + branch
      }[failure]
      expect(first.stdout).toContain(reason)
      expect(git(repo, ["rev-parse", branch], env)).toBe(head)
      await writeFile(ready, "ready")
      if (failure === "conflict") {
        git(repo, ["revert", "--no-edit", "HEAD"], env)
        git(repo, ["push", "origin", base], env)
      }
      const retry = await runOrc(["run", ...flags], repo, dispatch(head))
      if (failure === "push") {
        expect(retry.exitCode).toBe(1)
        expect(retry.stderr).toContain("rebase step 1 has no recorded result")
      } else {
        expect(retry.exitCode).toBe(0)
        expect(retry.stdout).toContain("Rebased and pushed the existing PR branch.")
        expect(git(repo, ["ls-remote", "origin", "refs/heads/" + branch], env).split("\t")[0]).toBe(git(repo, ["rev-parse", branch], env))
      }
    })
  }, 40_000)
}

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
