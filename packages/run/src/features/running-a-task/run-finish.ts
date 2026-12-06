import { type Array as Arr, Effect } from "effect"
import { type DirectPrRecord, openDirectPr, type PullRequestOpener, validationRecord } from "../../entities/pull-request/index"
import { runGit } from "../../shared/process/index"
import { OrcRunError } from "../../shared/lib/index"
import type { LongSessionCounts, PiTokenUse } from "../../entities/agent/index"
import { prBodyFileName, type ChecksRoundSummary, type HistoryRun, type OrcRunCommit, type OrcRunReport, type RecordedFixAttempt } from "./run-record"
import { type PrDraft, runPrDraft } from "./pr-draft"
import { prAuthorBody, prRunResults, type ReviewSection } from "./pr-body"
import type { PickedReviewer, ResumePlan, ReviewEligibility, ReviewerPick, ReviewTurns, RunCheckpoints, SandboxOps } from "./run-ops"
import { reviewSentence, reviewAtHead, runReviewTurn } from "./review-turn"
import { type FailedReview, type ReviewOutcome, type ReviewFinding, reviewFailureOf } from "./review-outcome"
import { leftFindings, reviewStopReason, sameFinding, type ReviewStop } from "./left-findings"
import type { NoReviewerRoom } from "./reviewer-map"
import { writeReviewWait } from "./review-wait"

type OrcLoopEnd =
  | { readonly review: Extract<ReviewOutcome, { readonly status: "failed" }> }
  | {
    readonly review: Extract<ReviewOutcome, { readonly status: "passed" }>
    readonly sentPerRound: ReadonlyArray<ReadonlyArray<ReviewFinding>>
    readonly stop: ReviewStop
    readonly askUserFindings: ReadonlyArray<ReviewFinding>
  }

const reviewSignIn = (review: ReviewOutcome): Pick<OrcRunReport, "signInNeeded"> => {
  const signInNeeded = reviewFailureOf(review)?.signInNeeded
  return signInNeeded === undefined ? {} : { signInNeeded }
}

const unfixedSection = (review: ReviewOutcome): ReviewSection =>
  review.status === "failed" ? { kind: "failed", reason: review.reason } : { kind: "unfixed", findings: review.findings, failedReview: review.failedReview }

export const reviewEligibility = (
  run: Pick<HistoryRun, "agent">,
  plan: Pick<ResumePlan, "reviewWait">,
  checkpoints: Pick<RunCheckpoints, "branchImplementer">
): Effect.Effect<ReviewEligibility, OrcRunError> =>
  Effect.map(checkpoints.branchImplementer, (implementer) => ({ writerModel: implementer ?? run.agent.model, resumedForQuota: plan.reviewWait !== undefined }))

export const finishAfterChecks = (run: HistoryRun, base: { readonly runId: string; readonly runDir: string; readonly branch: string; readonly agentPath: string; readonly agentSource: string; readonly model: string; readonly sessionId: string | null; readonly sessionFile: string | null; readonly tokens: PiTokenUse | null; readonly sessionSize: LongSessionCounts | null; readonly markerVerified: boolean; readonly implementPassed: boolean; readonly prLink: null }, commits: Array<OrcRunCommit>, rounds: Array<ChecksRoundSummary>, fixes: Array<RecordedFixAttempt>, checkpoints: RunCheckpoints, runAgent: SandboxOps["runAgent"], plan: ResumePlan, orcLoop?: OrcLoopEnd): Effect.Effect<OrcRunReport, OrcRunError> =>
  Effect.gen(function*() {
    const checked = "Pi made " + commits.length.toString() + (commits.length === 1 ? " commit" : " commits") + " on " + run.branch + (rounds.at(-1)?.passed === true ? ", and the checks passed. " : ". No local checks ran. ")
    const settled = { ...base, commits, checksRounds: rounds, fixes, fixAttempts: fixes.length }
    const eligibility = yield* reviewEligibility(run, plan, checkpoints)
    const draftBody = draftWithFirstReviewer(run, run.delivery.reviewers, runAgent, eligibility)
    if (run.delivery.kind === "orc") {
      if (orcLoop === undefined) {
        return yield* new OrcRunError({ message: "orc: an orc delivery run reached its PR without the review fix loop" })
      }
      const reviewed = checked + reviewSentence(orcLoop.review)
      if (!("stop" in orcLoop)) {
        return { ...settled, ...reviewSignIn(orcLoop.review), completed: false, prLink: null, endReason: reviewed }
      }
      const left = leftFindings(orcLoop.review.findings, orcLoop.sentPerRound, orcLoop.stop, orcLoop.askUserFindings)
      const pr = yield* openPullRequest(run, run.delivery.opener, draftBody, rounds, checkpoints, { kind: "left", findings: left, failedReview: orcLoop.review.failedReview })
      return { ...settled, ...reviewSignIn(orcLoop.review), completed: pr.status === "opened", prLink: pr.prLink, endReason: reviewed + "The review fix loop stopped because " + reviewStopReason(orcLoop.stop) + ". " + pr.result }
    }
    const { opener, reviewers } = run.delivery
    return yield* Effect.gen(function*() {
      const review = yield* reviewAtHead(run, plan.priorDir, reviewRound(run, reviewers, checkpoints, runAgent, eligibility, "direct-PR", 1))
      if (review.reusedFrom !== null) {
        const at = new Date().toISOString()
        yield* checkpoints.reviewDone(null, 1, review, at, at)
      }
      const pr = yield* openPullRequest(run, opener, draftBody, rounds, checkpoints, unfixedSection(review))
      const reviewed = checked + reviewSentence(review)
      return { ...settled, ...reviewSignIn(review), completed: pr.status === "opened", prLink: pr.prLink, endReason: reviewed + pr.result }
    }).pipe(
      Effect.catchTag("NoReviewerRoom", (error) =>
        writeReviewWait(run, plan, error, { sentPerRound: [], askUserFindings: [] }).pipe(
          Effect.as({ ...settled, completed: false, prLink: null, endReason: checked + error.message, waitingForReviewer: true as const })
        )
      )
    )
  })

type PassedReview = Extract<ReviewOutcome, { readonly status: "passed" }>

const recordedTurn = (
  run: HistoryRun,
  checkpoints: RunCheckpoints,
  mode: "direct-PR" | "orc",
  attempt: number,
  picked: PickedReviewer
): Effect.Effect<ReviewOutcome, OrcRunError> =>
  Effect.gen(function*() {
    const started = new Date().toISOString()
    yield* checkpoints.reviewStart(picked.reviewer, attempt, started)
    const account = { agent: run.agent, account: picked.runsOnTaskAccount ? run.account : undefined }
    const review = yield* runReviewTurn(run, picked.runAgent, picked.reviewer, mode, attempt, account)
    yield* checkpoints.reviewDone(picked.reviewer, attempt, { ...review, reusedFrom: null }, started, new Date().toISOString())
    return review
  })

const mergedReview = (run: HistoryRun, round: number, findings: ReadonlyArray<ReviewFinding>, failedReview: FailedReview | null): Effect.Effect<ReviewOutcome> => {
  const file = run.path.join(run.runDir, "reviews-" + round.toString() + ".json")
  const passed: PassedReview = failedReview === null ? { status: "passed", findings, file } : { status: "passed", findings, file, failedReview }
  return run.fs.writeFileString(file, JSON.stringify(findings, null, 2) + "\n").pipe(
    Effect.as(passed),
    Effect.catchTag("PlatformError", (cause) => Effect.succeed({ status: "failed" as const, reason: "orc cannot write " + file + ": " + cause.message }))
  )
}

// Every reviewer is picked before the first one runs, so a run that must wait for a reviewer spends no review on this round.
export const reviewRound = (
  run: HistoryRun,
  turns: ReviewTurns,
  checkpoints: RunCheckpoints,
  runAgent: SandboxOps["runAgent"],
  eligibility: ReviewEligibility,
  mode: "direct-PR" | "orc",
  round: number
): Effect.Effect<ReviewOutcome, OrcRunError | NoReviewerRoom> =>
  Effect.flatMap(turns, (picks) => {
    const firstAttempt = (round - 1) * picks.length + 1
    return pickedRound(run, picks, checkpoints, runAgent, eligibility, mode, round, firstAttempt).pipe(
      Effect.catchTag("NoReviewerRoom", (error) => {
        const at = new Date().toISOString()
        return checkpoints.reviewDone(null, firstAttempt, { status: "failed", reason: error.message, reusedFrom: null }, at, at).pipe(Effect.andThen(Effect.fail(error)))
      })
    )
  })

const pickedRound = (
  run: HistoryRun,
  picks: Arr.NonEmptyReadonlyArray<ReviewerPick>,
  checkpoints: RunCheckpoints,
  runAgent: SandboxOps["runAgent"],
  eligibility: ReviewEligibility,
  mode: "direct-PR" | "orc",
  round: number,
  firstAttempt: number
): Effect.Effect<ReviewOutcome, OrcRunError | NoReviewerRoom> =>
  Effect.gen(function*() {
    const [firstTurn, ...laterTurns] = picks
    const firstPicked = yield* firstTurn(runAgent, eligibility)
    const laterPicked = yield* Effect.forEach(laterTurns, (pick) => pick(runAgent, eligibility))
    const first = yield* recordedTurn(run, checkpoints, mode, firstAttempt, firstPicked)
    if (first.status === "failed" || laterPicked.length === 0) {
      return first
    }
    const findings = [...first.findings]
    for (const [index, picked] of laterPicked.entries()) {
      const later = yield* recordedTurn(run, checkpoints, mode, firstAttempt + index + 1, picked)
      if (later.status === "failed") {
        const { reason, signInNeeded } = later
        return yield* mergedReview(run, round, findings, { review: index + 2, reason, ...(signInNeeded === undefined ? {} : { signInNeeded }) })
      }
      findings.push(...later.findings.filter((finding) => !findings.some((held) => sameFinding(held, finding))))
    }
    return yield* mergedReview(run, round, findings, null)
  })

const draftWithFirstReviewer = (run: HistoryRun, turns: ReviewTurns, runAgent: SandboxOps["runAgent"], eligibility: ReviewEligibility): Effect.Effect<PrDraft | null> =>
  Effect.flatMap(turns, ([first]) => first(runAgent, eligibility)).pipe(
    Effect.flatMap((picked) => runPrDraft(run, picked.runAgent, picked.reviewer)),
    Effect.catchTags({
      NoReviewerRoom: () => Effect.succeed(null),
      OrcRunError: () => Effect.succeed(null)
    })
  )

const markdownBytes = (body: string): number => new TextEncoder().encode(body).byteLength

const openPullRequest = Effect.fnUntraced(function*(
  run: HistoryRun,
  opener: PullRequestOpener,
  draftBody: Effect.Effect<PrDraft | null>,
  rounds: ReadonlyArray<ChecksRoundSummary>,
  checkpoints: RunCheckpoints,
  review: ReviewSection
): Effect.fn.Return<DirectPrRecord, OrcRunError> {
  yield* checkpoints.pullRequestStart(new Date().toISOString())
  const logged = yield* runGit(run.spawner, run.git, ["log", "-1", "--format=%H%n%s", run.branch], run.worktreeDir)
  const [head, subject] = logged.stdout.trim().split("\n")
  if (logged.exitCode !== 0 || !head) {
    return yield* new OrcRunError({ message: "orc: cannot read the PR head of " + run.branch })
  }
  const authorBody = Effect.gen(function*() {
    const draft = yield* draftBody
    const taskText = yield* run.fs.readFileString(run.taskPath).pipe(Effect.catchTag("PlatformError", () => Effect.succeed("")))
    const author = prAuthorBody(draft, taskText)
    if (markdownBytes(author) > 8 * 1024) yield* Effect.logWarning("Orc's PR draft exceeds the 8 KiB author body budget.")
    return author
  })
  const bodyFile = run.path.join(run.runDir, prBodyFileName)
  const writeBody = Effect.fnUntraced(function*(body: string) {
    if (markdownBytes(body) > 64 * 1024) {
      return yield* new OrcRunError({ message: "orc: the PR body exceeds 64 KiB; it was not published" })
    }
    yield* run.fs.writeFileString(bodyFile, body).pipe(
      Effect.mapError((cause) => new OrcRunError({ message: "orc: cannot write " + bodyFile + ": " + String(cause) }))
    )
    return bodyFile
  })
  const validation = validationRecord(prRunResults(head, rounds.at(-1)?.checks ?? [], review))
  const pr = yield* openDirectPr(opener, run.branch, subject?.trim() || run.branch, { authorBody, validation, writeBody })
  yield* checkpoints.pullRequestDone(pr)
  return pr
})
