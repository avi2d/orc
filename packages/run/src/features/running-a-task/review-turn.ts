import { Effect, Option, Result, Schema } from "effect"
import { finalReplyText, type AgentFile } from "../../entities/agent/index"
import { runGit } from "../../shared/process/index"
import type { HistoryRun } from "./run-record"
import { OrcRunError } from "../../shared/lib/index"
import type { AgentRun, AgentRunResult, SandboxOps } from "./run-ops"
import { agentError, agentExitFailure, readAgentSession } from "./agent-failure"
import { pathRulesSection, projectPathRules } from "./review-path-rules"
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

export const readDiff = (
  run: Pick<HistoryRun, "fs" | "path" | "piSessionDir" | "spawner" | "git" | "projectDir" | "branch">
): Effect.Effect<string, OrcRunError> =>
  Effect.gen(function*() {
    const diffed = yield* runGit(run.spawner, run.git, ["diff", "HEAD..." + run.branch, "--"], run.projectDir)
    if (diffed.exitCode !== 0) {
      return yield* new OrcRunError({ message: "orc cannot read the branch diff: " + diffed.stderr.trim() })
    }
    const file = run.path.join(run.piSessionDir, diffFileName)
    yield* run.fs.writeFileString(file, diffed.stdout).pipe(
      Effect.mapError((cause) => new OrcRunError({ message: "orc cannot write " + file + ": " + String(cause) }))
    )
    return file
  })

const reviewPrompt = (reviewer: AgentFile, taskFile: string, diffFile: string): string =>
  [reviewer.body, "", "The task sits in " + taskFile + ".", "The branch diff sits in " + diffFile + "."].join("\n")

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
  writer: Pick<HistoryRun, "account" | "agent"> = { agent: reviewer }
): Effect.Effect<ReviewOutcome> =>
  Effect.gen(function*() {
    const diffed = yield* readDiff(run).pipe(Effect.result)
    if (Result.isFailure(diffed)) {
      return { status: "failed", reason: diffed.failure.message }
    }
    const rules = mode === "orc" ? yield* projectPathRules(run).pipe(Effect.result) : Result.succeed([])
    if (Result.isFailure(rules)) {
      return { status: "failed", reason: rules.failure.message }
    }
    const step = `review step ${attempt}`
    const first = reviewPrompt(reviewer, run.path.join(run.piSessionDir, "task.md"), diffed.success) + topicRule + (mode === "orc" ? orcRules : "") + pathRulesSection(rules.success)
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
        return withSession({ status: "failed", reason: agentError(writer, reviewer, step, result.failure.message) })
      }
      sessionFile = result.success.sessionFile ?? sessionFile
      const jsonl = yield* readAgentSession(run, result.success.sessionFile)
      const failure = agentExitFailure(writer, reviewer, step, result.success.end, jsonl)
      if (failure !== null) return withSession({ status: "failed", reason: failure })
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
    const head = yield* runGit(run.spawner, run.git, ["rev-parse", "--verify", run.branch], run.worktreeDir).pipe(
      Effect.map((result) => result.exitCode === 0 ? result.stdout.trim() : ""),
      Effect.catchTag("OrcRunError", () => Effect.succeed(""))
    )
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

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim()

export const failedReviewSentence = (failed: FailedReview): string =>
  "Review " + failed.review.toString() + " failed, so only the findings of the reviews before it count: " + oneLine(failed.reason) + "."

export const reviewSentence = (outcome: ReviewOutcome): string =>
  outcome.status === "passed"
    ? "The review turn recorded " + outcome.findings.length.toString() + (outcome.findings.length === 1 ? " finding" : " findings") + " in " + outcome.file + ". "
      + (outcome.failedReview === undefined ? "" : failedReviewSentence(outcome.failedReview) + " ")
    : "The review turn failed, so the review did not pass: " + oneLine(outcome.reason) + ". "
