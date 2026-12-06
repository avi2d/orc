import { Effect, Option, Result, Schema } from "effect"
import { finalReplyText, type AgentFile } from "../../entities/agent/index"
import { runGit } from "../../shared/process/index"
import type { HistoryRun } from "./run-record"
import { OrcRunError } from "../../shared/lib/index"
import type { AgentRun, AgentRunResult, SandboxOps } from "./run-ops"
import { agentProviderFailure, readAgentSession, type RunAccount } from "./agent-failure"
import { pathRulesSection, projectPathRules, readChangedFiles } from "./review-path-rules"
import { decodeOrcReviewFindings, type FailedReview, RecordedReview, ReviewFindings, type ReviewFinding, type ReviewOutcome, type ReviewAtHeadOutcome } from "./review-outcome"

const ReviewCheckpoint = Schema.Struct({ head: Schema.String, outcome: RecordedReview })
const decodeCheckpoint = Schema.decodeUnknownOption(Schema.fromJsonString(ReviewCheckpoint))
export const checkpointFileName = "review-checkpoint.json"

const reviewFileName = "review.json"

const maxReviewAnswers = 2

const decodeFindings = Schema.decodeUnknownResult(Schema.fromJsonString(ReviewFindings))

export const readOnlyTools = ["read", "grep", "find", "ls"]

const readFindings = (reply: string | null, mode: "direct-PR" | "orc"): Result.Result<ReadonlyArray<ReviewFinding>, string> => {
  if (reply === null) {
    return Result.fail("the reply did not stop cleanly")
  }
  if (mode === "orc") {
    const decoded = decodeOrcReviewFindings(reply.trim())
    return Result.isFailure(decoded) ? Result.fail(decoded.failure.name + ": " + decoded.failure.message) : Result.succeed(decoded.success)
  }
  const decoded = decodeFindings(reply.trim())
  return Result.isFailure(decoded) ? Result.fail(decoded.failure.message) : Result.succeed(decoded.success)
}

const diffFileName = "diff.md"

const fixDiffFileName = "fix-diff.md"

const earlierFindingsFileName = "earlier-findings.json"

interface FixRange {
  readonly base: string
  readonly head: string
}

export interface RepeatScope {
  readonly earlierFindings: ReadonlyArray<ReviewFinding>
  readonly fix: FixRange | null
}

type DiffRun = Pick<HistoryRun, "fs" | "path" | "piSessionDir" | "spawner" | "git" | "projectDir" | "branch">

const writeSessionFile = (run: DiffRun, fileName: string, text: string): Effect.Effect<string, OrcRunError> => {
  const file = run.path.join(run.piSessionDir, fileName)
  return run.fs.writeFileString(file, text).pipe(
    Effect.as(file),
    Effect.mapError((cause) => new OrcRunError({ message: "orc cannot write " + file + ": " + String(cause) }))
  )
}

const writeDiff = (run: DiffRun, range: string, fileName: string, what: string): Effect.Effect<string, OrcRunError> =>
  Effect.gen(function*() {
    const diffed = yield* runGit(run.spawner, run.git, ["diff", range, "--"], run.projectDir)
    if (diffed.exitCode !== 0) {
      return yield* new OrcRunError({ message: "orc cannot read " + what + ": " + diffed.stderr.trim() })
    }
    return yield* writeSessionFile(run, fileName, diffed.stdout)
  })

const branchRange = (run: Pick<HistoryRun, "branch">): string => "HEAD..." + run.branch

export const readDiff = (run: DiffRun): Effect.Effect<string, OrcRunError> =>
  writeDiff(run, branchRange(run), diffFileName, "the branch diff")

export const branchHead = (run: Pick<HistoryRun, "spawner" | "git" | "worktreeDir" | "branch">): Effect.Effect<string> =>
  runGit(run.spawner, run.git, ["rev-parse", "--verify", run.branch], run.worktreeDir).pipe(
    Effect.map((result) => result.exitCode === 0 ? result.stdout.trim() : ""),
    Effect.catchTag("OrcRunError", () => Effect.succeed(""))
  )

const earlierLines = (earlierFile: string, change: string): ReadonlyArray<string> => [
  "The earlier findings sit in " + earlierFile + ".",
  "Report an earlier finding again, with its topic, when " + change + " did not resolve it."
]

const reviewPrompt = (reviewer: AgentFile, taskFile: string, diffFile: string, earlierFile: string | null = null): string =>
  [
    reviewer.body,
    "",
    "The task sits in " + taskFile + ".",
    "The branch diff sits in " + diffFile + ".",
    ...(earlierFile === null ? [] : earlierLines(earlierFile, "the branch"))
  ].join("\n")

const repeatPrompt = (reviewer: AgentFile, taskFile: string, diffFile: string, touched: ReadonlyArray<string>, earlierFile: string): string =>
  [
    reviewer.body,
    "",
    "The task sits in " + taskFile + ".",
    "A fix round changed the branch after the earlier review.",
    "The fix diff sits in " + diffFile + ".",
    ...(touched.length === 0 ? ["The fix touched no files."] : ["Review only the files the fix touched, one path per line:", ...touched]),
    ...earlierLines(earlierFile, "the fix")
  ].join("\n")

interface ReviewInputs {
  readonly prompt: string
  readonly range: string
}

const fixInputs = (run: DiffRun, fix: FixRange): Effect.Effect<{ readonly range: string; readonly diffFile: string; readonly touched: ReadonlyArray<string> }, OrcRunError> =>
  Effect.gen(function*() {
    const range = fix.base + ".." + fix.head
    const diffFile = yield* writeDiff(run, range, fixDiffFileName, "the fix diff")
    const touched = yield* readChangedFiles(run, range)
    return { range, diffFile, touched }
  })

const reviewInputs = (run: DiffRun, reviewer: AgentFile, scope: RepeatScope | null): Effect.Effect<ReviewInputs, OrcRunError> =>
  Effect.gen(function*() {
    const taskFile = run.path.join(run.piSessionDir, "task.md")
    const earlierFile = scope === null ? null : yield* writeSessionFile(run, earlierFindingsFileName, JSON.stringify(scope.earlierFindings, null, 2) + "\n")
    const fixed = scope === null || scope.fix === null ? null : yield* fixInputs(run, scope.fix).pipe(Effect.catchTag("OrcRunError", () => Effect.succeed(null)))
    if (fixed === null || earlierFile === null) {
      const diffFile = yield* readDiff(run)
      return { prompt: reviewPrompt(reviewer, taskFile, diffFile, earlierFile), range: branchRange(run) }
    }
    return { prompt: repeatPrompt(reviewer, taskFile, fixed.diffFile, fixed.touched, earlierFile), range: fixed.range }
  })

const topicRule = "\nAdd a topic field to each finding: a short stable slug for the problem. Keep the same topic for the same problem across review rounds and across reviewers."

const orcRules = "\nFor this review, severity must be error, warning or info, instead of any other severity names. Set action to exactly ask-user when the finding needs the user's decision; otherwise describe the fix."

const rerunPrompt = (problem: string): string =>
  [
    "orc could not read your findings: " + problem + ".",
    "Print only the findings JSON array again, with nothing before or after it and no code fence."
  ].join("\n")

export const readReply = (run: Pick<HistoryRun, "fs">, sessionFile: string | null): Effect.Effect<string | null> =>
  readAgentSession(run, sessionFile).pipe(Effect.map((jsonl) => jsonl === null ? null : finalReplyText(jsonl)))

const recordReview = (
  run: Pick<HistoryRun, "fs" | "path" | "runDir">,
  findings: ReadonlyArray<ReviewFinding>,
  attempt: number
): Effect.Effect<ReviewOutcome> =>
  Effect.gen(function*() {
    const file = run.path.join(run.runDir, attempt === 1 ? reviewFileName : "review-" + attempt.toString() + ".json")
    const written = yield* run.fs.writeFileString(file, JSON.stringify(findings, null, 2) + "\n").pipe(Effect.result)
    return Result.isSuccess(written)
      ? { status: "passed", findings, file }
      : { status: "failed", reason: "orc cannot write " + file + ": " + written.failure.message }
  })

export const runReviewTurn = (
  run: Pick<HistoryRun, "fs" | "path" | "runDir" | "piSessionDir" | "spawner" | "git" | "projectDir" | "worktreeDir" | "branch">,
  runAgent: SandboxOps["runAgent"],
  reviewer: AgentFile,
  mode: "direct-PR" | "orc" = "direct-PR",
  attempt = 1,
  account: RunAccount = { agent: reviewer },
  scope: RepeatScope | null = null
): Effect.Effect<ReviewOutcome> =>
  Effect.gen(function*() {
    const inputs = yield* reviewInputs(run, reviewer, scope).pipe(Effect.result)
    if (Result.isFailure(inputs)) {
      return { status: "failed", reason: inputs.failure.message }
    }
    const rules = mode === "orc" ? yield* projectPathRules(run, inputs.success.range).pipe(Effect.result) : Result.succeed([])
    if (Result.isFailure(rules)) {
      return { status: "failed", reason: rules.failure.message }
    }
    const step = `review step ${attempt}`
    const first = inputs.success.prompt + topicRule + (mode === "orc" ? orcRules : "") + pathRulesSection(rules.success)
    let prompt = first
    let resumeSession: string | null = null
    let problem = ""
    let sessionFile: string | undefined
    const onSession: AgentRun["onSession"] = (file) => Effect.sync(() => { sessionFile = file })
    const withSession = (outcome: ReviewOutcome): ReviewOutcome =>
      sessionFile === undefined ? outcome : { ...outcome, sessionFile }
    for (let answer = 1; answer <= maxReviewAnswers; answer += 1) {
      const result: Result.Result<AgentRunResult, OrcRunError> = yield* runAgent({ agent: { ...reviewer, tools: readOnlyTools }, prompt, logFile: "review-" + answer.toString() + ".log", resumeSession, withoutAsks: true, onSession }).pipe(Effect.result)
      if (Result.isFailure(result)) {
        return withSession({ status: "failed", reason: result.failure.message })
      }
      sessionFile = result.success.sessionFile ?? sessionFile
      const jsonl = yield* readAgentSession(run, result.success.sessionFile)
      const failure = agentProviderFailure(account, reviewer, step, result.success.end, jsonl)
      if (failure !== null) return withSession({ status: "failed", ...failure })
      const findings = readFindings(jsonl === null ? null : finalReplyText(jsonl), mode)
      if (Result.isSuccess(findings)) {
        return withSession(yield* recordReview(run, findings.success, attempt))
      }
      problem = findings.failure
      resumeSession = result.success.sessionFile ?? resumeSession
      prompt = resumeSession === null ? first + "\n" + rerunPrompt(problem) : rerunPrompt(problem)
    }
    return withSession({ status: "failed", reason: "the reviewer gave " + maxReviewAnswers.toString() + " answers orc could not read, the last because " + problem })
  })

export const reviewAtHead = <E>(
  run: Pick<HistoryRun, "fs" | "path" | "runDir" | "spawner" | "git" | "worktreeDir" | "branch">,
  priorDir: string | null,
  review: Effect.Effect<ReviewOutcome, E>
): Effect.Effect<ReviewAtHeadOutcome, E> =>
  Effect.gen(function*() {
    const head = yield* branchHead(run)
    const saved = priorDir === null ? null : yield* run.fs.readFileString(run.path.join(priorDir, checkpointFileName)).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(null)))
    const decoded = saved === null ? Option.none() : decodeCheckpoint(saved)
    const reusable = head !== "" && Option.isSome(decoded) && decoded.value.head === head ? decoded.value : null
    const reusedFrom = reusable !== null && priorDir !== null ? run.path.basename(priorDir) : null
    const outcome = reusable !== null
      ? yield* recordReview(run, reusable.outcome.findings, 1)
      : yield* review
    if (outcome.status === "passed" && outcome.failedReview === undefined && head !== "") {
      const file = run.path.join(run.runDir, checkpointFileName)
      const { status, findings, file: reviewFile } = outcome
      yield* run.fs.writeFileString(file, JSON.stringify({ head, outcome: { status, findings, file: reviewFile } }) + "\n").pipe(Effect.result)
    }
    return { ...outcome, reusedFrom }
  })

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim().replace(/\.$/, "")

export const failedReviewSentence = (failed: FailedReview): string =>
  "Review " + failed.review.toString() + " failed, so only the findings of the reviews before it count: " + oneLine(failed.reason) + "."

export const reviewSentence = (outcome: ReviewOutcome): string =>
  outcome.status === "passed"
    ? "The review turn recorded " + outcome.findings.length.toString() + (outcome.findings.length === 1 ? " finding" : " findings") + " in " + outcome.file + ". "
      + (outcome.failedReview === undefined ? "" : failedReviewSentence(outcome.failedReview) + " ")
    : "The review turn failed, so the review did not pass: " + oneLine(outcome.reason) + ". "
