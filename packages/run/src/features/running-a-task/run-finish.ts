import { type Array as Arr, Effect } from "effect"
import { type DirectPrRecord, openDirectPr, type PullRequestOpener } from "../../entities/pull-request/index"
import { branchCommits, runGit } from "../../shared/process/index"
import { isAgentFailureReason, OrcRunError } from "../../shared/lib/index"
import type { LongSessionCounts, PiTokenUse } from "../../entities/agent/index"
import { prBodyFileName, type ChecksRoundSummary, type HistoryRun, type OrcRunCommit, type OrcRunReport, type RecordedFixAttempt } from "./run-record"
import { type DiagramTurnResult, runDiagramTurn } from "./diagram-turn"
import type { PickedReviewer, ResumePlan, ReviewEligibility, ReviewerPick, ReviewTurns, RunCheckpoints, SandboxOps } from "./run-ops"
import { failedReviewSentence, type RepeatScope, reviewSentence, reviewAtHead, runReviewTurn } from "./review-turn"
import { type FailedReview, type ReviewOutcome, type ReviewFinding, reviewFailureOf } from "./review-outcome"
import { beatReadsChecks } from "./checks"
import { leftFindings, leftReasonLine, reviewStopReason, sameFinding, type LeftFinding, type ReviewStop } from "./left-findings"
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

type ReviewSection =
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "unfixed"; readonly findings: ReadonlyArray<ReviewFinding>; readonly failedReview?: FailedReview | undefined }
  | { readonly kind: "left"; readonly findings: ReadonlyArray<LeftFinding>; readonly failedReview?: FailedReview | undefined }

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
    const drawDiagram = drawWithFirstReviewer(run, run.delivery.reviewers, runAgent, eligibility)
    if (run.delivery.kind === "orc") {
      if (orcLoop === undefined) {
        return yield* new OrcRunError({ message: "orc: an orc delivery run reached its PR without the review fix loop" })
      }
      const reviewed = checked + reviewSentence(orcLoop.review)
      if (!("stop" in orcLoop)) {
        return { ...settled, ...reviewSignIn(orcLoop.review), completed: false, prLink: null, endReason: reviewed }
      }
      const left = leftFindings(orcLoop.review.findings, orcLoop.sentPerRound, orcLoop.stop, orcLoop.askUserFindings)
      const pr = yield* openPullRequest(run, run.delivery.opener, drawDiagram, rounds, checkpoints, { kind: "left", findings: left, failedReview: orcLoop.review.failedReview })
      return { ...settled, ...reviewSignIn(orcLoop.review), completed: pr.status === "opened", prLink: pr.prLink, endReason: reviewed + "The review fix loop stopped because " + reviewStopReason(orcLoop.stop) + ". " + pr.result }
    }
    const { opener, reviewers } = run.delivery
    return yield* Effect.gen(function*() {
      const review = yield* reviewAtHead(run, plan.priorDir, reviewRound(run, reviewers, checkpoints, runAgent, eligibility, "direct-PR", 1))
      if (review.reusedFrom !== null) {
        const at = new Date().toISOString()
        yield* checkpoints.reviewDone(null, 1, review, at, at)
      }
      const pr = yield* openPullRequest(run, opener, drawDiagram, rounds, checkpoints, unfixedSection(review))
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
  picked: PickedReviewer,
  scope: RepeatScope | null
): Effect.Effect<ReviewOutcome, OrcRunError> =>
  Effect.gen(function*() {
    const started = new Date().toISOString()
    yield* checkpoints.reviewStart(picked.reviewer, attempt, started)
    const account = { agent: run.agent, account: picked.runsOnTaskAccount ? run.account : undefined }
    const review = yield* runReviewTurn(run, picked.runAgent, picked.reviewer, mode, attempt, account, scope)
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
  round: number,
  scope: RepeatScope | null = null
): Effect.Effect<ReviewOutcome, OrcRunError | NoReviewerRoom> =>
  Effect.flatMap(turns, (picks) => {
    const firstAttempt = (round - 1) * picks.length + 1
    return pickedRound(run, picks, checkpoints, runAgent, eligibility, mode, round, firstAttempt, scope).pipe(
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
  firstAttempt: number,
  scope: RepeatScope | null
): Effect.Effect<ReviewOutcome, OrcRunError | NoReviewerRoom> =>
  Effect.gen(function*() {
    const [firstTurn, ...laterTurns] = picks
    const firstPicked = yield* firstTurn(runAgent, eligibility)
    const laterPicked = yield* Effect.forEach(laterTurns, (pick) => pick(runAgent, eligibility))
    const first = yield* recordedTurn(run, checkpoints, mode, firstAttempt, firstPicked, scope)
    if (first.status === "failed" || laterPicked.length === 0) {
      return first
    }
    const findings = [...first.findings]
    for (const [index, picked] of laterPicked.entries()) {
      const later = yield* recordedTurn(run, checkpoints, mode, firstAttempt + index + 1, picked, scope)
      if (later.status === "failed") {
        const { reason, signInNeeded } = later
        return yield* mergedReview(run, round, findings, { review: index + 2, reason, ...(signInNeeded === undefined ? {} : { signInNeeded }) })
      }
      findings.push(...later.findings.filter((finding) => !findings.some((held) => sameFinding(held, finding))))
    }
    return yield* mergedReview(run, round, findings, null)
  })

const findingLine = (finding: ReviewFinding): string =>
  "- " + finding.severity + " `" + finding.id + "` at `" + finding.file + (finding.line === null ? "" : ":" + finding.line.toString()) + "`: " + finding.description + " Action: " + finding.action

const leftFindingLines = (left: LeftFinding): string =>
  findingLine(left.finding) + "\n  - " + leftReasonLine(left.reason)

export interface PrBodyInput {
  readonly why: string | null
  readonly taskText: string
  readonly subjects: ReadonlyArray<string>
  readonly diagram: string | null
  readonly passed: ReadonlyArray<string>
  readonly review: ReviewSection
}

const checkedSentence = (passed: ReadonlyArray<string>): string =>
  passed.length === 0
    ? "orc opened this PR without local checks. " + beatReadsChecks
    : "orc opened this PR after " + passed.join(", ") + " passed."

const openCountLine = (findings: ReadonlyArray<unknown>, subject: string, none: string): string =>
  findings.length === 0
    ? none
    : subject + " left " + findings.length.toString() + (findings.length === 1 ? " finding" : " findings") + " open, listed below."

const reviewStatusLine = (section: ReviewSection): string => {
  if (section.kind === "failed") {
    return "The review turn failed, so this PR lists no review findings." + (isAgentFailureReason(section.reason) ? " " + section.reason.replace(/\s+/g, " ").trim() : "")
  }
  if (section.failedReview === undefined) {
    return openCountLine(section.findings, "The review", "The review found nothing.")
  }
  return failedReviewSentence(section.failedReview) + "\n" + openCountLine(section.findings, "The reviews before it", "The reviews before it found nothing.")
}

const openFindingLines = (section: ReviewSection): string => {
  if (section.kind === "failed" || section.findings.length === 0) {
    return ""
  }
  if (section.kind === "unfixed") return "\n## Open review findings\n\n" + section.findings.map(findingLine).join("\n") + "\n"
  const open = section.findings.filter((left) => left.finding.action !== "ask-user")
  const needsPerson = section.findings.filter((left) => left.finding.action === "ask-user")
  const openSection = open.length === 0 ? "" : "\n## Open review findings\n\n" + open.map(leftFindingLines).join("\n") + "\n"
  const personSection = needsPerson.length === 0 ? "" : "\n## Findings that need a person\n\n" + needsPerson.map(leftFindingLines).join("\n") + "\n"
  return openSection + personSection
}

const reasonFallback = "No reason was recorded for this change; see What changed."

const normalizedWords = (text: string): Array<string> =>
  text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

const repeatsTaskText = (text: string, taskText: string): boolean => {
  const words = normalizedWords(text)
  const normalizedTask = " " + normalizedWords(taskText).join(" ") + " "
  const copiedRun = words.some((_, index) =>
    index + 8 <= words.length && normalizedTask.includes(" " + words.slice(index, index + 8).join(" ") + " ")
  )
  return copiedRun
}

export const prBody = (input: PrBodyInput): string => {
  const reason = input.why?.trim() ?? ""
  const why = reason === "" || repeatsTaskText(reason, input.taskText) ? reasonFallback : reason
  const chart = input.diagram !== null && repeatsTaskText(input.diagram, input.taskText) ? null : input.diagram
  const changed = input.subjects.length === 0
    ? "No commits landed on the branch."
    : input.subjects.map((subject) => "- " + subject).join("\n")
  const diagram = chart === null ? "" : "\n## How it fits\n\n```mermaid\n" + chart + "\n```\n"
  return "## Why\n\n" + why + "\n\n## What changed\n\n" + changed + "\n" + diagram + "\n## How it was checked\n\n" + checkedSentence(input.passed) + "\n" + reviewStatusLine(input.review) + "\n" + openFindingLines(input.review)
}

const drawWithFirstReviewer = (run: HistoryRun, turns: ReviewTurns, runAgent: SandboxOps["runAgent"], eligibility: ReviewEligibility): Effect.Effect<DiagramTurnResult> =>
  Effect.flatMap(turns, ([first]) => first(runAgent, eligibility)).pipe(
    Effect.flatMap((picked) => runDiagramTurn(run, picked.runAgent, picked.reviewer)),
    Effect.catchTags({
      NoReviewerRoom: () => Effect.succeed({ diagram: { kind: "none" }, why: null } as const),
      OrcRunError: () => Effect.succeed({ diagram: { kind: "none" }, why: null } as const)
    })
  )

const openPullRequest = (
  run: HistoryRun,
  opener: PullRequestOpener,
  drawDiagram: Effect.Effect<DiagramTurnResult>,
  rounds: ReadonlyArray<ChecksRoundSummary>,
  checkpoints: RunCheckpoints,
  review: ReviewSection
): Effect.Effect<DirectPrRecord, OrcRunError> =>
  Effect.gen(function*() {
    yield* checkpoints.pullRequestStart(new Date().toISOString())
    const head = yield* runGit(run.spawner, run.git, ["log", "-1", "--format=%s", run.branch], run.worktreeDir).pipe(
      Effect.map((logged) => logged.stdout.trim()),
      Effect.catchTag("OrcRunError", () => Effect.succeed(""))
    )
    const listed = yield* branchCommits(run.spawner, run.git, run.branch, run.projectDir).pipe(Effect.catchTag("OrcRunError", () => Effect.succeed([] as Array<OrcRunCommit>)))
    const subjects = listed.map((commit) => commit.subject.trim()).filter((subject) => subject !== "")
    const bodySubjects = subjects.length > 0 ? subjects : (head !== "" ? [head] : [])
    const prepareBody = Effect.gen(function*() {
      const drawn = yield* drawDiagram
      const diagram = drawn.diagram.kind === "mermaid" ? drawn.diagram.chart : null
      const taskText = yield* run.fs.readFileString(run.taskPath).pipe(Effect.catchTag("PlatformError", () => Effect.succeed("")))
      const bodyFile = run.path.join(run.runDir, prBodyFileName)
      yield* run.fs.writeFileString(bodyFile, prBody({ why: drawn.why, taskText, subjects: bodySubjects, diagram, passed: rounds.at(-1)?.checks.map((check) => check.name) ?? [], review })).pipe(
        Effect.mapError((cause) => new OrcRunError({ message: "orc: cannot write " + bodyFile + ": " + String(cause) }))
      )
      return bodyFile
    })
    const pr = yield* openDirectPr(opener, run.branch, head !== "" ? head : run.branch, prepareBody)
    yield* checkpoints.pullRequestDone(pr)
    return pr
  })
