import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect, FileSystem, Path } from "effect"
import { ChildProcessSpawner } from "effect/process"
import type { AgentFile } from "../../../packages/run/src/entities/agent/index"
import { executorForRun } from "../../../packages/run/src/entities/executor/index"
import { reviewRound } from "../../../packages/run/src/features/running-a-task/run-finish"
import type { HistoryRun } from "../../../packages/run/src/features/running-a-task/run-record"
import type { ReviewerPick, RunCheckpoints, SandboxOps } from "../../../packages/run/src/features/running-a-task/run-ops"
import { pickReviewer, reviewSlots, type ReviewSlot } from "../../../packages/run/src/features/running-a-task/reviewer-map"
import type { ReviewFinding } from "../../../packages/run/src/features/running-a-task/review-outcome"
import type { Mode } from "../../fixtures/review-extraction/severity"
import { git, gitOutput, verifyRange } from "./git"

export interface ReplayRange {
  readonly base: string
  readonly mergeBase: string
  readonly head: string
  readonly mode: Mode
}

export interface ReplaySlot {
  readonly slot: string
  model: string | null
  attempts: number
}

export interface ReplayResult<Item> extends ReplayRange {
  readonly status: "Completed" | "Incomplete" | "Blocked" | "Failed"
  readonly slots: [ReplaySlot, ReplaySlot]
  readonly findings: ReadonlyArray<Item>
}

export const otherModel = "script/other"
export const writerModel = "script/writer"

export const replaySlots = (first: string | null, second: string | null, firstAttempts: number, secondAttempts: number): [ReplaySlot, ReplaySlot] => [
  { slot: reviewSlots[0].list, model: first, attempts: firstAttempts },
  { slot: reviewSlots[1].list, model: second, attempts: secondAttempts }
] satisfies [ReplaySlot, ReplaySlot]

const reviewer: AgentFile = {
  kind: "reviewer",
  model: writerModel,
  thinking: "off",
  tools: [],
  body: "Review the pinned change.",
  path: "scripted-reviewer",
  source: "bundled"
}

export const scratchGit = (repo: string, dest: string): string => {
  git(repo, "clone", "--quiet", "--bare", "--shared", "--template=", "--", repo, dest)
  return dest
}

const prepareLegacyInput = (projectDir: string, runDir: string, range: ReplayRange, receipt: boolean): string => {
  git(projectDir, "update-ref", "--no-deref", "HEAD", range.base)
  git(projectDir, "update-ref", "refs/heads/replay", range.head)
  verifyRange(projectDir, git(projectDir, "rev-parse", "HEAD"), range.mergeBase, git(projectDir, "rev-parse", "refs/heads/replay"))

  // The round reads Git relative to project HEAD, and only the path config from the head checkout.
  const headDir = join(runDir, "head")
  mkdirSync(headDir, { recursive: true })
  const config = ".no-mistakes.yaml"
  if (range.mode === "orc") {
    if (receipt) writeFileSync(join(headDir, config), "{}\n")
    else if (git(projectDir, "ls-tree", range.head, "--", config) !== "") {
      writeFileSync(join(headDir, config), gitOutput(projectDir, "show", range.head + ":" + config))
    }
  }
  return headDir
}

const unexpected = Effect.die("Scripted replay reached a non-review operation")
const checkpoints: RunCheckpoints = {
  branchImplementer: unexpected,
  implementStart: () => unexpected, implementSession: () => unexpected, implementDone: () => unexpected,
  checksRoundStart: () => unexpected, checksRoundDone: () => unexpected,
  fixStart: () => unexpected, fixSession: () => unexpected, fixDone: () => unexpected,
  questionAsked: () => unexpected, pullRequestStart: () => unexpected, pullRequestDone: () => unexpected,
  reviewStart: () => Effect.void, reviewDone: () => Effect.void
}

export const legacyReplay = async (
  projectDir: string,
  runDir: string,
  range: ReplayRange,
  replies: readonly [ReadonlyArray<string>, ReadonlyArray<string>],
  blockSecond: boolean,
  receipt: boolean
): Promise<ReplayResult<ReviewFinding>> => {
  const worktreeDir = prepareLegacyInput(projectDir, runDir, range, receipt)
  const slots = replaySlots(null, null, 0, 0)
  const runAgent = (index: 0 | 1): SandboxOps["runAgent"] => () => Effect.sync(() => {
    const slot = slots[index]
    const reply = replies[index].at(slot.attempts++)
    if (reply === undefined) throw new Error("No scripted reply left for " + slot.slot)
    const sessionFile = join(runDir, slot.slot + "-" + slot.attempts.toString() + ".jsonl")
    const message = { role: "assistant", content: [{ type: "text", text: reply }], stopReason: "stop" }
    writeFileSync(sessionFile, JSON.stringify({ type: "message", message }) + "\n")
    return { sessionId: null, sessionFile, end: { kind: "exited", exitCode: 0 }, commits: [] }
  })
  const pick = (slot: ReviewSlot, index: 0 | 1): ReviewerPick => (_runAgent, { writerModel: author }) =>
    pickReviewer({ default: { otherFamily: [otherModel], sameFamily: ["author"] } }, author, slot,
      () => blockSecond && index === 1 ? { kind: "no-room", reason: "scripted quota" } : { kind: "room" }).pipe(
      Effect.map(({ model }) => {
        slots[index].model = model
        return { reviewer: { ...reviewer, model }, runAgent: runAgent(index), runsOnTaskAccount: false }
      })
    )
  const reviewers = Effect.succeed([pick(reviewSlots[0], 0), pick(reviewSlots[1], 1)] as const)
  const outcome = await Effect.runPromise(Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const opener = { fetch: unexpected, push: unexpected, existing: unexpected, create: () => unexpected, readBody: () => unexpected, editBody: () => unexpected }
    const run: HistoryRun = {
      fs, path, spawner, projectDir, worktreeDir, runDir, piSessionDir: runDir, hostSessionsDir: runDir,
      git: "git", runId: "scripted-replay", branch: "refs/heads/replay", started: "", taskPath: join(runDir, "task.md"),
      agent: { ...reviewer, kind: "implementer" }, fixer: { ...reviewer, kind: "fixer" },
      instructions: null, sandbox: "none", machine: null,
      asks: { runDir, askDir: runDir, extensionFile: "", waitSeconds: 0, priorOpen: [], executor: executorForRun(runDir),
        state: { next: 1, asked: null, timedOut: null, asks: [], recorded: new Set(), corrected: new Map(), correctionsSent: 0 } },
      delivery: { kind: "direct-PR", opener, reviewers }
    }
    return yield* reviewRound(run, reviewers, checkpoints, () => unexpected, { writerModel, resumedForQuota: false }, range.mode, 1).pipe(
      Effect.catchTag("NoReviewerRoom", () => Effect.succeed(null))
    )
  }).pipe(Effect.provide(BunServices.layer)))
  const diff = join(runDir, "diff.md")
  if (existsSync(diff) && readFileSync(diff, "utf8") !== gitOutput(projectDir, "diff", range.mergeBase, range.head, "--")) {
    throw new Error("The legacy reviewer received a diff outside the pinned range")
  }
  const status = outcome === null ? "Blocked" : outcome.status === "failed"
    ? outcome.signInNeeded === undefined ? "Failed" : "Blocked"
    : outcome.failedReview === undefined ? "Completed" : "Incomplete"
  return { ...range, status, slots, findings: outcome?.status === "passed" ? outcome.findings : [] }
}
