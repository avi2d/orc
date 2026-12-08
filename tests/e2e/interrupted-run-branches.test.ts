import { expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { git, keyedProvider, loginProvider, runOrc, withNoSandboxFixture, writeConfig } from "./no-sandbox-fixture"
import { interceptGit, stubPi } from "./interrupted-run-fixture"

test("orc run retries a recorded failure on the same commit but not after the branch moves", async () => {
  await withNoSandboxFixture(async ({ repo, fakeBin, env }) => {
    const trace = join(fakeBin, "trace")
    await stubPi(fakeBin, [
      'printf "called\\n" >> "$TRACE"',
      "exit 3"
    ])
    const branch = "orc/recorded-failure"
    const flags = ["--sandbox", "none", "--branch", branch]
    const first = await runOrc(["run", "task.md", ...flags], repo, env)
    expect(first.stdout).toContain("Pi exited with code 3")
    const verified = await runOrc(["run", ...flags], repo, env)
    expect(verified.stdout).toContain("Pi exited with code 3")
    expect(readFileSync(trace, "utf8")).toBe("called\ncalled\n")

    git(repo, ["switch", branch], env)
    git(repo, ["commit", "--allow-empty", "-qm", "Change the result commit"], env)
    git(repo, ["switch", "-"], env)

    const mismatch = await runOrc(["run", ...flags], repo, env)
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

const foreignConfig = { providers: [loginProvider, keyedProvider], models: { implementer: "acme-go/coder-1", fixer: "acme-go/coder-1" } }

test("orc run accepts a user branch but refuses another home's recorded ownership", async () => {
  await withNoSandboxFixture(async ({ repo, env }) => {
    const branch = "orc/user-branch"
    git(repo, ["branch", branch], env)
    const flags = ["--sandbox", "none", "--delivery", "direct-PR", "--branch", branch]
    const first = await runOrc(["run", "task.md", ...flags], repo, env)
    expect(first.exitCode).toBe(0)
    const foreign = { ...env, ORC_HOME: join(repo, "..", "other-orc-home") }
    await writeConfig(foreign, foreignConfig)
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
    await writeConfig(foreign, foreignConfig)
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
    await writeConfig(foreign, foreignConfig)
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
