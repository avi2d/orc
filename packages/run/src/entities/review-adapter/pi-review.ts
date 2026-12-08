import { type ReviewResultV1, type ReviewInputV1, loadReviewInput, reviewChange } from "@avi2dg/orc-review"
import { Clock, Effect, FileSystem, Path, Result, Schema } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { type AgentExec } from "../../shared/sandbox/index"
import { agentFailureReason, providerProblem } from "../../shared/lib/index"
import { providerOfModel } from "../../shared/config/index"
import { quotaPercentAt, runQuotaAdapter } from "../../shared/quota-source/index"
import { ReviewRange } from "@avi2dg/orc-schema"
import { type AgentFile, askSetupFor, failingFileName, finalReplyError, finalReplyText, type PiPacing, type PiRun, runPi } from "../agent/index"

type RunAgent = Parameters<typeof reviewChange>[1]["runAgent"]
type Turn = Parameters<RunAgent>[0]
type Reply = Effect.Success<ReturnType<RunAgent>>

export interface ReviewLaunch {
  readonly agent: AgentFile
  readonly account: string
  readonly exec: AgentExec
  readonly sessionDir: string
}

export interface ProtectedReview {
  // The runner owns the checkout and keeps it unchanged until the review returns.
  readonly checkout: string
  readonly intent: ReviewInputV1["intent"]
  readonly writerModel: ReviewInputV1["writerModel"]
  readonly reviewers: ReviewInputV1["reviewers"]
  readonly launches: ReadonlyArray<ReviewLaunch>
  readonly logDir: string
  readonly minimumRemainingPercent: number
  readonly pacing: PiPacing
}

const { base: Base, head: Head } = ReviewRange.fields
const readRevision = Schema.decodeUnknownResult(Schema.Struct({ base: Base, head: Head }))

const failedInput = (message: string): ReviewResultV1 =>
  ({ version: "review-result.v1", status: "Failed", reason: { kind: "input", message } })

const readQuota = Effect.fnUntraced(function*(launches: ReadonlyArray<ReviewLaunch>, quotaExecutable?: string) {
  const accounts = [...new Set(launches.map(({ account }) => account))]
  const batch = JSON.stringify({
    schema: "orc.adapter.request.v1",
    commands: [],
    queries: accounts.map((objectId) => ({ kind: "quota", objectId }))
  })
  const { observations } = yield* runQuotaAdapter(batch, quotaExecutable)
  return new Map(observations.map((observation) => [observation.objectId, observation]))
})

const launchFailure = (message: string): Reply => ({ kind: "agent", message })

const replyOf = ({ end, sessionFile }: PiRun, jsonl: string | null, launch: ReviewLaunch): Reply => {
  if (end.kind !== "exited") return launchFailure("Pi did not finish the review (" + end.kind + ").")
  const error = jsonl === null ? null : finalReplyError(jsonl)
  const problem = (error === null ? null : providerProblem(error)) ?? end.providerProblem
  const reason = (cause: Parameters<typeof agentFailureReason>[3]) =>
    agentFailureReason("review", providerOfModel(launch.agent.model), launch.account, cause)
  if (problem !== undefined) return { kind: problem === "quota" ? "no-room" : "sign-in", message: reason({ kind: problem }) }
  if (error !== null) return launchFailure(reason({ kind: "error", detail: error }))
  if (end.exitCode !== 0) return launchFailure(reason({ kind: "exit", code: end.exitCode }))
  return { kind: "reply", text: jsonl === null ? null : finalReplyText(jsonl), session: sessionFile }
}

const reviewTools = ["read", "grep", "find", "ls"]

const piTurn = Effect.fnUntraced(function*(context: ProtectedReview, launch: ReviewLaunch, turn: Turn) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  if ((yield* fs.realPath(launch.exec.cwd)) !== (yield* fs.realPath(turn.revision.repo))) {
    return launchFailure("The review sandbox does not use the protected checkout.")
  }
  const id = crypto.randomUUID()
  const pi = yield* runPi(spawner, fs, path, launch.exec, {
    agent: { ...launch.agent, kind: "reviewer", tools: reviewTools },
    prompt: turn.prompt,
    instructions: null,
    logFile: path.join(context.logDir, id + ".log"),
    sessionDir: launch.sessionDir,
    resumeSession: turn.resumeSession,
    failingFile: path.join(context.logDir, id + "-" + failingFileName),
    asks: askSetupFor(context.logDir, launch.sessionDir, 0, []),
    withoutAsks: true,
    onSession: () => Effect.void
  }, context.pacing)
  const jsonl = pi.sessionFile === null ? null : yield* fs.readFileString(pi.sessionFile).pipe(
    Effect.catchTag("PlatformError", () => Effect.succeed(null))
  )
  return replyOf(pi, jsonl, launch)
})

export const runProtectedReview = Effect.fnUntraced(function*<E>(
  review: Schema.JsonObject,
  context: ProtectedReview | null,
  reserveSlot: Effect.Effect<boolean, E>,
  quotaExecutable?: string
) {
  const revision = readRevision(review, { onExcessProperty: "error" })
  if (Result.isFailure(revision)) return failedInput("A review needs pinned base and head commit IDs.")
  if (context === null) return failedInput("The runner has no protected checkout for this attempt.")
  const input = yield* Effect.result(loadReviewInput({ repo: context.checkout, ...revision.success }))
  if (Result.isFailure(input)) return failedInput(input.failure.message)
  const { baseSha: base, mergeBaseSha: mergeBase, headSha: head, diff, changedPaths } = input.success
  const rules = input.success.rules.flatMap(({ path, instructions }) => {
    const glob = new Bun.Glob(path)
    return changedPaths.some((file) => glob.match(file)) && instructions.trim() !== ""
      ? ["Apply only to paths matching " + JSON.stringify(path) + ":\n" + instructions.trim()]
      : []
  })
  const launches = new Map(context.launches.map((launch) => [launch.agent.model, launch]))
  const quota = yield* readQuota([...launches.values()], quotaExecutable)
  const now = yield* Clock.currentTimeMillis
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const reserve = yield* Effect.cached(reserveSlot)
  return yield* reviewChange({
    repo: context.checkout, base, mergeBase, head, diff, rules,
    intent: context.intent, writerModel: context.writerModel, reviewers: context.reviewers
  }, {
    roomOf: (model) => {
      const launch = launches.get(model)
      if (launch === undefined) return { kind: "no-room", reason: "no sandbox and account are configured for this model" }
      const observation = quota.get(launch.account)
      const remaining = observation === undefined ? undefined : quotaPercentAt(observation, now)
      if (remaining === undefined) return { kind: "no-room", reason: "no fresh quota for " + launch.account }
      return remaining > 0 && remaining >= context.minimumRemainingPercent
        ? { kind: "room" }
        : { kind: "no-room", reason: "not enough quota for " + launch.account }
    },
    runAgent: (turn) => Effect.gen(function*() {
      const launch = launches.get(turn.reviewer.model)
      if (launch === undefined) return launchFailure("The selected reviewer has no launch configuration.")
      if (!(yield* reserve)) return { kind: "no-room", message: "No machine slot is available for this review." } satisfies Reply
      return yield* piTurn(context, launch, turn).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.catch((cause) => Effect.succeed(launchFailure(cause.message)))
      )
    })
  })
})
