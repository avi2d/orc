import { describe, expect, test } from "bun:test"
import { chmod, mkdir, readFile, realpath, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect, Layer, Result } from "effect"
import { openItems, openRunDeaths } from "../../packages/run/src/entities/attention/index"
import { listTasks } from "../../packages/run/src/entities/backlog/index"
import { fixedReviewers, mapReviewers } from "../../packages/run/src/features/running-a-task/run-deliverer"
import { runById } from "../../packages/run/src/entities/run-history/index"
import { readResult } from "../../packages/run/src/features/queueing-a-task/runner-result"
import { runWithHistory } from "../../packages/run/src/features/running-a-task/run"
import { closeFinished } from "../../packages/run/src/widgets/beat/beat-close"
import { config, pueueDone, startTaskOne } from "../lib/dispatch-beat"
import { runFull } from "../../packages/run/src/features/running-a-task/run-loop"
import type { ResumePlan, RunCheckpoints } from "../../packages/run/src/features/running-a-task/run-ops"
import type { HistoryRun, RecordedFixAttempt } from "../../packages/run/src/features/running-a-task/run-record"
import { type FakeAgent, type FakeCheck, fakeOps } from "../lib/fake-ops"
import { freshPlan, historyFor, openDb, withHome } from "../lib/run-loop-helpers"
import { cleanFinish, commitOnBranch, git, reviewer, sessionEnding, withPushedBase, withRepo } from "./run-helpers"

const branch = "orc/orc-1"
const stamp = "2026-10-27T10:02:00.000Z"
const expired = "this login reached its time limit and cannot be renewed"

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
    const base = await Effect.runPromise(historyFor("run-failures", home, await realpath(dir), stamp, gitWrapper))
    await mkdir(base.hostSessionsDir, { recursive: true })
    await mkdir(base.piSessionDir, { recursive: true })
    const model = "claude-bridge/sonnet"
    const reply = Effect.succeed({ stdout: "", stderr: "", exitCode: 0 })
    const run: HistoryRun = {
      ...base, branch, account: "work", agent: { ...base.agent, model }, fixer: { ...base.fixer, model },
      delivery: { kind: "orc", maxFixRounds: 1, reviewers: fixedReviewers({ ...reviewer, model }), opener: { fetch: reply, push: reply, existing: reply, create: () => reply } }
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

const rebaseOnly = ({ run, sha }: RunFixture) => {
  const plan: ResumePlan = { ...freshPlan, priorWriter: { name: "fix", attempt: 2 } }
  const ops = fakeOps({
    runAgent: async () => { throw new Error("an agent ran during a rebase-only run") },
    execCheck: unexpectedCheck
  }, run.hostSessionsDir)
  const rebase = { head: sha, pr: "https://github.com/example/orc/pull/7" }
  return runFull({ ...run, rebase }, ops, plan, checkpoints(() => {}))
}

const reviewerLoginFailure = (expiredRound: 1 | 2): Promise<void> =>
  withRun(async ({ run, sha, home }) => {
    const start = ["orc", "runner", "start"] as const
    await startTaskOne(home, start, null)
    await writeFile(run.taskPath, "Change the fixture.\n")
    let reviewTurns = 0
    const ops = fakeOps({
      runAgent: async ({ agent }, sessions) => {
        if (agent.kind !== "reviewer") {
          return { sessionFile: await finishSession(sessions, agent.kind, cleanFinish), commits: [{ sha }] }
        }
        reviewTurns += 1
        const rejected = reviewTurns === expiredRound
        const message = rejected
          ? { role: "assistant", stopReason: "error", errorMessage: expired, content: [] }
          : { role: "assistant", stopReason: "stop", content: [{ type: "text", text: JSON.stringify([
            { topic: "fixture", id: "r1", severity: "error", file: "seed.txt", line: 1, description: "Change the fixture", action: "auto-fix" }
          ]) }] }
        return { sessionFile: await finishSession(sessions, "review-" + reviewTurns, message), commits: [], exitCode: rejected ? 1 : 0 }
      },
      execCheck: async () => ({ stdout: "", stderr: "", exitCode: 0 })
    }, run.hostSessionsDir)
    const db = await openDb(home)
    const report = await Effect.runPromise(runWithHistory(db, run, ops)).finally(() => db.close())
    expect(report.completed).toBe(false)
    expect(report.fixAttempts).toBe(expiredRound - 1)
    expect(reviewTurns).toBe(expiredRound)
    const sweep = { ...config, machines: [{ name: "mac", slots: 1, start }] }
    const layer = Layer.merge(BunServices.layer, pueueDone(home, { Failed: 1 }, run.projectDir))
    const task = (await Effect.runPromise(listTasks(home).pipe(Effect.provide(layer)))).at(0)
    if (task === undefined) throw new Error("missing task")
    const progress = await Effect.runPromise(closeFinished({ root: home, home, config: sweep }, task).pipe(Effect.provide(layer)))
    expect(progress).toMatchObject({ kind: "ended", action: { kind: "closed", outcome: "failed" } })
    if (progress.kind !== "ended") throw new Error("missing closing action")
    await Effect.runPromise(openRunDeaths(home, [progress.action], stamp).pipe(Effect.provide(layer)))
    const items = await Effect.runPromise(openItems(home).pipe(Effect.provide(layer)))
    expect(items[0]?.item).toMatchObject({ kind: "run-died", recommendation: "sign in again, then rerun" })
    expect(items[0]?.item.text).toContain(`Agent failed in review step ${expiredRound} with the claude-bridge account "work". The login expired. Sign in again to the claude-bridge account "work" before rerunning.`)
  })

describe("an Orc ship run that cannot continue", () => {
  test("an expired login on the first review closes the run instead of automatically retrying it", () => reviewerLoginFailure(1))

  test("an expired login after a review fix recommends signing in instead of retrying the run", () => reviewerLoginFailure(2))

  test("a reviewer login failure closes the task instead of parking when the next round has no reviewer quota", async () => {
    await withRun(async ({ run, sha, home }) => {
      const start = ["orc", "runner", "start"] as const
      await startTaskOne(home, start, null)
      await writeFile(run.taskPath, "Change the fixture.\n")
      let reviewTurns = 0
      let roomReadings = 0
      const ops = fakeOps({
        runAgent: async ({ agent }, sessions) => {
          if (agent.kind !== "reviewer") {
            return { sessionFile: await finishSession(sessions, agent.kind, cleanFinish), commits: [{ sha }] }
          }
          reviewTurns += 1
          const rejected = reviewTurns === 2
          const message = rejected
            ? { role: "assistant", stopReason: "error", errorMessage: expired, content: [] }
            : { role: "assistant", stopReason: "stop", content: [{ type: "text", text: JSON.stringify([
              { topic: "fixture", id: "r1", severity: "error", file: "seed.txt", line: 1, description: "Change the fixture", action: "auto-fix" }
            ]) }] }
          return { sessionFile: await finishSession(sessions, "review-" + reviewTurns, message), commits: [], exitCode: rejected ? 1 : 0 }
        },
        execCheck: async () => ({ stdout: "", stderr: "", exitCode: 0 })
      }, run.hostSessionsDir)
      const reviewers = mapReviewers({
        map: { default: { otherFamily: ["openai/reviewer"], sameFamily: ["author"] } },
        reviewer,
        readRoom: Effect.sync(() => {
          roomReadings += 1
          const room = roomReadings === 1 ? { kind: "room" } as const : { kind: "no-room", reason: "quota exhausted" } as const
          return () => room
        }),
        openReviewer: () => Effect.succeed(ops.runAgent)
      })
      const db = await openDb(home)
      const report = await Effect.runPromise(runWithHistory(db, { ...run, delivery: { ...run.delivery, reviewers } }, ops)).finally(() => db.close())
      expect(report.completed).toBe(false)
      expect(report.fixAttempts).toBe(1)
      expect(report.waitingForReviewer).toBe(true)
      expect(report.signInNeeded).toEqual({ provider: "claude-bridge", account: null })
      expect(reviewTurns).toBe(2)
      expect(roomReadings).toBe(2)
      const sweep = { ...config, machines: [{ name: "mac", slots: 1, start }] }
      const layer = Layer.merge(BunServices.layer, pueueDone(home, { Failed: 1 }, run.projectDir))
      const result = await Effect.runPromise(readResult("orc-1", home).pipe(Effect.provide(layer)))
      expect(result.run).toMatchObject({
        status: "failed", reviewerWait: { reason: expect.stringContaining("no model left") },
        signInNeeded: { provider: "claude-bridge", account: null }
      })
      const task = (await Effect.runPromise(listTasks(home).pipe(Effect.provide(layer)))).at(0)
      if (task === undefined) throw new Error("missing task")
      const progress = await Effect.runPromise(closeFinished({ root: home, home, config: sweep }, task).pipe(Effect.provide(layer)))
      expect(progress).toMatchObject({
        kind: "ended", action: { kind: "closed", outcome: "failed", reason: expect.stringContaining("Sign in again to the local claude-bridge account") }
      })
      const tasks = await Effect.runPromise(listTasks(home).pipe(Effect.provide(layer)))
      expect(tasks[0]?.state).toMatchObject({ kind: "closed", closing: { outcome: "failed" } })
      expect(tasks[0]?.parked).toBeNull()
    })
  })

  test("a failed sign-in marker write leaves the ended run failed instead of running", async () => {
    await withRun(async ({ run, sha, home }) => {
      await writeFile(run.taskPath, "Change the fixture.\n")
      const marker = join(run.runDir, "sign-in-needed.json")
      await mkdir(marker)
      const ops = fakeOps({
        runAgent: async ({ agent }, sessions) => agent.kind === "reviewer"
          ? {
            sessionFile: await finishSession(sessions, "review", { role: "assistant", stopReason: "error", errorMessage: expired, content: [] }),
            commits: [], exitCode: 1
          }
          : { sessionFile: await finishSession(sessions, "implement", cleanFinish), commits: [{ sha }] },
        execCheck: async () => ({ stdout: "", stderr: "", exitCode: 0 })
      }, run.hostSessionsDir)
      const db = await openDb(home)
      try {
        const result = await Effect.runPromise(runWithHistory(db, run, ops).pipe(Effect.result))
        expect(Result.isFailure(result) ? result.failure.message : null).toContain("orc: cannot write " + marker)
        const recorded = await Effect.runPromise(runById(db, run.runId))
        expect(recorded).toMatchObject({ status: "failed", endReason: expect.stringContaining("The login expired.") })
        expect(recorded?.ended).toEqual(expect.any(String))
      } finally {
        db.close()
      }
    })
  })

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
    await withRun(async (fixture) => {
      const { run, rebases } = fixture
      const file = "seed.txt"
      await writeFile(join(run.worktreeDir, file), "unfinished edit\n")
      if (change === "staged") git(run.worktreeDir, ["add", file])
      const result = await Effect.runPromise(rebaseOnly(fixture).pipe(Effect.result))
      expect(Result.isFailure(result) && "message" in result.failure ? result.failure.message : null)
        .toBe("The fix step 2 left uncommitted changes in the run copy. Orc did not rebase " + branch + ". Commit or set aside the changes before rerunning.")
      expect(await rebases()).toEqual([])
      expect(await readFile(join(run.worktreeDir, file), "utf8")).toBe("unfinished edit\n")
    })
  })

  test.each(["tracked content", "moved HEAD"])("a rebase-only run allows a submodule with %s instead of refusing it as an uncommitted change", async (change) => {
    await withRun(async (fixture) => withRepo(async (dependency) => {
      const { run, rebases } = fixture
      git(run.worktreeDir, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", dependency, "dep"])
      git(run.worktreeDir, ["commit", "-qam", "Add dependency"])
      const sha = git(run.worktreeDir, ["rev-parse", "HEAD"])
      git(run.worktreeDir, ["push", "-q", "origin", branch])
      const dep = join(run.worktreeDir, "dep")
      await writeFile(join(dep, "seed.txt"), "dependency edit\n")
      if (change === "moved HEAD") {
        git(dep, ["-c", "user.name=orc test", "-c", "user.email=orc@test.invalid", "commit", "-qam", "Change dependency"])
      }
      const depHead = git(dep, ["rev-parse", "HEAD"])
      expect(git(run.worktreeDir, ["status", "--porcelain=v1", "--ignore-submodules=none"])).not.toBe("")
      const result = await Effect.runPromise(rebaseOnly({ ...fixture, sha }))
      expect(result.completed).toBe(true)
      expect(await rebases()).toHaveLength(1)
      expect(await readFile(join(dep, "seed.txt"), "utf8")).toBe("dependency edit\n")
      expect(git(dep, ["rev-parse", "HEAD"])).toBe(depHead)
    }))
  })

  test("a rebase-only run rebases past an untracked file instead of refusing it as an uncommitted change", async () => {
    await withRun(async (fixture) => {
      const { run, rebases } = fixture
      git(run.worktreeDir, ["push", "-q", "origin", branch])
      await writeFile(join(run.worktreeDir, "notes.txt"), "scratch\n")
      const result = await Effect.runPromise(rebaseOnly(fixture))
      expect(result.completed).toBe(true)
      expect(await rebases()).toHaveLength(1)
      expect(await readFile(join(run.worktreeDir, "notes.txt"), "utf8")).toBe("scratch\n")
    })
  })
})
