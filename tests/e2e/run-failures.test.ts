import { describe, expect, test } from "bun:test"
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect, Result } from "effect"
import { openItems, openRunDeaths } from "../../packages/run/src/entities/attention/index"
import { runFull } from "../../packages/run/src/features/running-a-task/run-loop"
import type { ResumePlan, RunCheckpoints } from "../../packages/run/src/features/running-a-task/run-ops"
import type { HistoryRun, RecordedFixAttempt } from "../../packages/run/src/features/running-a-task/run-record"
import { type FakeAgent, type FakeCheck, fakeOps } from "../lib/fake-ops"
import { historyFor, withHome } from "../lib/run-loop-helpers"
import { cleanFinish, commitOnBranch, git, sessionEnding, withPushedBase, withRepo } from "./run-helpers"

const branch = "orc/test"
const stamp = "2026-11-20T12:00:00.000Z"
const expired = "this login reached its time limit and cannot be renewed"

const freshPlan: ResumePlan = {
  implementSessionId: null, implementSessionFile: null, inheritedImplement: null, skipImplement: false, skipChecks: false,
  answers: [], inheritedRounds: [], inheritedFixes: [], fixSessionId: null, fixSessionFile: null, fixRunning: false,
  handover: null, priorDir: null, cleanupPriorDir: null
}

interface RunFixture {
  readonly run: HistoryRun
  readonly sha: string
  readonly home: string
  readonly rebases: () => Promise<ReadonlyArray<string>>
}

const withRun = (use: (fixture: RunFixture) => Promise<void>): Promise<void> =>
  withRepo((dir) => withHome((home) => withPushedBase(dir, async () => {
    await writeFile(join(dir, ".no-mistakes.yaml"), "commands:\n  lint: bun run lint\n")
    git(dir, ["add", ".no-mistakes.yaml"])
    git(dir, ["commit", "-qm", "add checks config"])
    git(dir, ["push"])
    const sha = await commitOnBranch(dir, branch)
    git(dir, ["checkout", branch])
    const calls = join(home, "git-calls")
    const gitWrapper = join(home, "git")
    await writeFile(calls, "")
    await writeFile(gitWrapper, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$0-calls"\nexec git "$@"\n')
    await chmod(gitWrapper, 0o755)
    const base = await Effect.runPromise(historyFor("run-failures", home, dir, stamp, gitWrapper))
    await mkdir(base.hostSessionsDir, { recursive: true })
    await mkdir(base.piSessionDir, { recursive: true })
    const model = "claude-bridge/sonnet"
    const reply = Effect.succeed({ stdout: "", stderr: "", exitCode: 0 })
    const run: HistoryRun = {
      ...base, account: "work", agent: { ...base.agent, model }, fixer: { ...base.fixer, model },
      delivery: { ...base.delivery, kind: "orc", maxFixRounds: 1, opener: { fetch: reply, push: reply, existing: reply, create: () => reply } }
    }
    const rebases = async () => (await readFile(calls, "utf8")).split("\n").filter((line) => line.startsWith("rebase "))
    await use({ run, sha, home, rebases })
  })))

const checkpoints = (fixDone: (fix: RecordedFixAttempt) => void): RunCheckpoints => {
  const skip = () => Effect.void
  return {
    branchImplementer: Effect.succeed(null), implementStart: skip, implementSession: skip, implementDone: skip,
    checksRoundStart: skip, checksRoundDone: skip, fixStart: skip, fixSession: skip, fixDone: (fix) => Effect.sync(() => fixDone(fix)),
    reviewStart: skip, reviewDone: skip, pullRequestStart: skip, pullRequestDone: skip, questionAsked: skip
  }
}

const finishSession = async (sessionDir: string, name: string, message: Record<string, unknown>): Promise<string> => {
  const file = join(sessionDir, name + ".jsonl")
  await writeFile(file, sessionEnding(message))
  return file
}

const unexpectedCheck: FakeCheck = async () => { throw new Error("a check ran after the agent stopped") }

describe("an Orc ship run that cannot continue", () => {
  test("an expired login in a fix fails that step without running more checks or another rebase", async () => {
    await withRun(async ({ run, sha, home, rebases }) => {
      let rebaseCountAtFix: number | undefined
      let checks = 0
      const fixes: Array<RecordedFixAttempt> = []
      const runAgent: FakeAgent = async ({ agent }, sessions) => {
        if (agent.kind === "implementer") {
          return { sessionFile: await finishSession(sessions, "implement", cleanFinish), commits: [{ sha }] }
        }
        if (agent.kind !== "fixer") throw new Error("a later agent ran after the fixer stopped")
        rebaseCountAtFix = (await rebases()).length
        await writeFile(join(run.worktreeDir, "seed.txt"), "unfinished edit\n")
        return {
          sessionFile: await finishSession(sessions, "fix", { role: "assistant", stopReason: "error", errorMessage: expired, content: [] }),
          commits: [], exitCode: 1
        }
      }
      const ops = fakeOps({ runAgent, execCheck: async () => {
        checks += 1
        return { stdout: "", stderr: "lint failed", exitCode: 1 }
      } }, run.hostSessionsDir)
      const result = await Effect.runPromise(runFull(run, ops, freshPlan, checkpoints((fix) => fixes.push(fix))))
      expect(result.completed).toBe(false)
      expect(result.endReason).toBe('Agent failed in fix step 1 with the claude-bridge account "work". The login expired.\nSign in again to the claude-bridge account "work" before rerunning.')
      expect(checks).toBe(1)
      expect(fixes).toMatchObject([{ status: "failed", attempt: 1 }])
      expect(rebaseCountAtFix).toBe(1)
      expect(await rebases()).toHaveLength(1)
      expect(await readFile(join(run.worktreeDir, "seed.txt"), "utf8")).toBe("unfinished edit\n")
      await Effect.runPromise(openRunDeaths(home, [{
        kind: "closed", task: "orc-1", machine: "runner", outcome: "failed", reason: result.endReason, pr: null, report: null
      }], stamp).pipe(Effect.provide(BunServices.layer)))
      const items = await Effect.runPromise(openItems(home).pipe(Effect.provide(BunServices.layer)))
      expect(items[0]?.item).toMatchObject({ kind: "run-died", recommendation: "sign in again, then rerun" })
      expect(items[0]?.item.text).toContain('Sign in again to the claude-bridge account "work" before rerunning.')
    })
  })

  test.each([
    ["expired login", expired, "The login expired.", 0],
    ["missing login", "Not logged in", "The account is not signed in.", 1],
    ["quota", "Usage limit exceeded", "The provider rejected the request because of a usage or rate limit.", 1],
    ["crash", null, "Pi exited with code 137.", 137]
  ] as const)("an implement %s fails the run before it attempts any rebase", async (_case, error, reason, exitCode) => {
    await withRun(async ({ run, sha, rebases }) => {
      const ops = fakeOps({
        runAgent: async (_request, sessions) => ({
          sessionFile: await finishSession(sessions, "implement", error === null ? cleanFinish : { role: "assistant", stopReason: "error", errorMessage: error, content: [] }),
          commits: [{ sha }], exitCode
        }),
        execCheck: unexpectedCheck
      }, run.hostSessionsDir)
      const result = await Effect.runPromise(runFull(run, ops, freshPlan, checkpoints(() => {})))
      expect(result.completed).toBe(false)
      expect(result.implementPassed).toBe(false)
      expect(result.endReason).toContain('Agent failed in implement step with the claude-bridge account "work". ' + reason)
      expect(await rebases()).toEqual([])
    })
  })

  test.each(["unstaged", "staged"])("a rebase-only run refuses %s changes and names the previous fix instead of calling Git rebase", async (change) => {
    await withRun(async ({ run, sha, rebases }) => {
      const file = "seed.txt"
      await writeFile(join(run.worktreeDir, file), "unfinished edit\n")
      if (change === "staged") git(run.worktreeDir, ["add", file])
      const rebase = { head: sha, pr: "https://github.com/example/orc/pull/7" }
      const plan: ResumePlan = { ...freshPlan, priorWriter: { name: "fix", attempt: 2 } }
      const ops = fakeOps({
        runAgent: async () => { throw new Error("an agent ran during a rebase-only run") },
        execCheck: unexpectedCheck
      }, run.hostSessionsDir)
      const result = await Effect.runPromise(runFull({ ...run, rebase }, ops, plan, checkpoints(() => {})).pipe(Effect.result))
      expect(Result.isFailure(result) && "message" in result.failure ? result.failure.message : null)
        .toBe("The fix step 2 left uncommitted changes in the run copy. Orc did not rebase orc/test. Commit or set aside the changes before rerunning.")
      expect(await rebases()).toEqual([])
      expect(await readFile(join(run.worktreeDir, file), "utf8")).toBe("unfinished edit\n")
    })
  })

  test("a rebase-only run rebases past an untracked file instead of refusing it as an uncommitted change", async () => {
    await withRun(async ({ run, sha, rebases }) => {
      git(run.worktreeDir, ["push", "-q", "origin", branch])
      await writeFile(join(run.worktreeDir, "notes.txt"), "scratch\n")
      const rebase = { head: sha, pr: "https://github.com/example/orc/pull/7" }
      const plan: ResumePlan = { ...freshPlan, priorWriter: { name: "fix", attempt: 2 } }
      const ops = fakeOps({
        runAgent: async () => { throw new Error("an agent ran during a rebase-only run") },
        execCheck: unexpectedCheck
      }, run.hostSessionsDir)
      const result = await Effect.runPromise(runFull({ ...run, rebase }, ops, plan, checkpoints(() => {})))
      expect(result.completed).toBe(true)
      expect(await rebases()).toHaveLength(1)
      expect(await readFile(join(run.worktreeDir, "notes.txt"), "utf8")).toBe("scratch\n")
    })
  })
})
