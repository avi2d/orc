import { expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { rename } from "node:fs/promises"
import { join } from "node:path"
import { binPath, git, runOrc, withNoSandboxFixture, writeScript } from "./no-sandbox-fixture"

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
