import type { Array as Arr, Effect } from "effect"
import type { AgentFile, PiRun, PiTokenUse, LongSessionCounts } from "../../entities/agent/index"
import type { CommandResult } from "../../shared/sandbox/index"
import type { OrcRunError } from "../../shared/lib/index"
import type { OpenQuestion, QuestionAnswer } from "../../entities/review-gate/index"
import type { DirectPrRecord } from "../../entities/pull-request/index"
import type { ChecksRoundSummary, OrcRunCommit, RecordedFixAttempt } from "../../entities/run-history/index"
import type { ReviewAtHeadOutcome } from "./review-outcome"
import type { NoReviewerRoom } from "./reviewer-map"
import type { ReviewWaitCheckpoint } from "./review-wait-checkpoint"

export interface AgentRun {
  readonly agent: AgentFile
  readonly prompt: string
  readonly logFile: string
  readonly resumeSession: string | null
  readonly withoutAsks?: true | undefined
  readonly onSession: (file: string) => Effect.Effect<void, OrcRunError>
}

export interface AgentRunResult extends PiRun {
  readonly commits: ReadonlyArray<{ readonly sha: string }>
}

export interface SandboxOps {
  readonly runAgent: (run: AgentRun) => Effect.Effect<AgentRunResult, OrcRunError>
  readonly execCheck: <E>(command: string, onOutput: (text: string) => Effect.Effect<void, E>) => Effect.Effect<CommandResult, OrcRunError | E>
}

export interface PickedReviewer {
  readonly reviewer: AgentFile
  readonly runAgent: SandboxOps["runAgent"]
  readonly runsOnTaskAccount: boolean
}

export interface ReviewEligibility {
  readonly writerModel: string
  readonly resumedForQuota: boolean
}

export type ReviewerPick = (runAgent: SandboxOps["runAgent"], eligibility: ReviewEligibility) => Effect.Effect<PickedReviewer, NoReviewerRoom | OrcRunError>

// A review round runs this once, so every pick in the round sees one quota reading.
export type ReviewTurns = Effect.Effect<Arr.NonEmptyReadonlyArray<ReviewerPick>>

export interface ResumePlan {
  readonly priorWriter?: WriterStep
  readonly implementSessionId: string | null
  readonly implementSessionFile: string | null
  readonly inheritedImplement: { readonly agentFile: string | null; readonly model: string | null; readonly thinking: string | null } | null
  readonly skipImplement: boolean
  readonly skipChecks: boolean
  readonly answers: ReadonlyArray<QuestionAnswer>
  readonly inheritedRounds: ReadonlyArray<ChecksRoundSummary>
  readonly inheritedFixes: ReadonlyArray<RecordedFixAttempt>
  readonly fixSessionId: string | null
  readonly fixSessionFile: string | null
  readonly fixRunning: boolean
  readonly handover: string | null
  readonly priorDir: string | null
  readonly cleanupPriorDir: string | null
  readonly reviewWait?: ReviewWaitCheckpoint
}

export interface AgentOutcome {
  readonly sessionId: string | null
  readonly sessionFile: string | null
  readonly commits: Array<OrcRunCommit>
  readonly tokens: PiTokenUse | null
  readonly sessionSize: LongSessionCounts | null
  readonly completed: boolean
  readonly markerVerified: boolean
  readonly endReason: string
}

export interface RunCheckpoints {
  readonly publicationStart?: Effect.Effect<void, OrcRunError>
  readonly rebase?: <A>(work: Effect.Effect<A, OrcRunError>) => Effect.Effect<A, OrcRunError>
  readonly branchImplementer: Effect.Effect<string | null, OrcRunError>
  readonly implementStart: (started: string) => Effect.Effect<void, OrcRunError>
  readonly implementSession: (file: string) => Effect.Effect<void, OrcRunError>
  readonly implementDone: (outcome: AgentOutcome, started: string, ended: string) => Effect.Effect<void, OrcRunError>
  readonly checksRoundStart: (round: number, started: string) => Effect.Effect<void, OrcRunError>
  readonly checksRoundDone: (round: ChecksRoundSummary) => Effect.Effect<void, OrcRunError>
  readonly fixStart: (attempt: number, started: string) => Effect.Effect<void, OrcRunError>
  readonly fixSession: (attempt: number, file: string) => Effect.Effect<void, OrcRunError>
  readonly fixDone: (fix: RecordedFixAttempt) => Effect.Effect<void, OrcRunError>
  readonly reviewStart: (reviewer: AgentFile, attempt: number, started: string) => Effect.Effect<void, OrcRunError>
  readonly reviewDone: (reviewer: AgentFile | null, attempt: number, outcome: ReviewAtHeadOutcome, started: string, ended: string) => Effect.Effect<void, OrcRunError>
  readonly pullRequestStart: (started: string) => Effect.Effect<void, OrcRunError>
  readonly pullRequestDone: (record: DirectPrRecord) => Effect.Effect<void, OrcRunError>
  readonly questionAsked: (step: AgentStep, question: OpenQuestion) => Effect.Effect<void, OrcRunError>
}

export type WriterStep = { readonly name: "implement"; readonly attempt: 1 } | { readonly name: "fix"; readonly attempt: number }

export type AgentStep = WriterStep | { readonly name: "pr"; readonly attempt: 1 }

export const agentStepLabel = (step: AgentStep): string =>
  step.name === "fix" ? `fix step ${step.attempt}` : `${step.name} step`
