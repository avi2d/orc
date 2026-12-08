import type { AttemptV1, CommandKeyV1, TaskV1 } from "../dispatch-contract/index"
import { continueReview, type NextReviewStep, type ReviewPolicy, type ReviewReply } from "./continuation"
import type { Finding } from "./findings"

type Task = Pick<typeof TaskV1.Type, "homeId" | "taskId" | "state">
type Attempt = Pick<typeof AttemptV1.Type, "homeId" | "taskId" | "attemptId" | "state">
type CommandKey = typeof CommandKeyV1.Type

interface ReviewSite {
  readonly task: Task
  readonly attempt: Attempt
  readonly head: string | null
}

interface ReviewRequest {
  readonly key: CommandKey & { readonly attemptId: string }
  readonly head: string
  readonly phase: "ready" | "pending" | "applied"
}

type ReviewerQuota = { readonly kind: "available" } | { readonly kind: "unavailable"; readonly reason: string }
type Refusal<Reason extends string> = { readonly kind: "refused"; readonly reason: Reason }
type SiteProblem = "wrong-task" | "wrong-attempt" | "wrong-head"
type AnswerWait = Extract<Attempt["state"], { readonly kind: "waiting-for-answer" }>

const refuse = <R extends string>(reason: R): Refusal<R> => ({ kind: "refused", reason })

type TaskRef = Pick<Task, "homeId" | "taskId">

const sameTask = (a: TaskRef, b: TaskRef): boolean =>
  a.homeId === b.homeId && a.taskId === b.taskId

const siteProblem = ({ task, attempt, head }: ReviewSite, request: ReviewRequest): SiteProblem | null => {
  const { key } = request
  if (!sameTask(task, key) || !sameTask(attempt, key)) return "wrong-task"
  if (task.state.kind !== "assigned" || task.state.attemptId !== key.attemptId || attempt.attemptId !== key.attemptId) return "wrong-attempt"
  if (head === null || head === "" || head !== request.head) return "wrong-head"
  return null
}

type Start =
  | Refusal<SiteProblem | "attempt-not-running" | "already-applied">
  | { readonly kind: "waiting"; readonly reason: "answer"; readonly question: Omit<AnswerWait, "kind"> }
  | { readonly kind: "waiting"; readonly reason: "result" }
  | { readonly kind: "waiting"; readonly reason: "quota"; readonly detail: string }
  | { readonly kind: "ready"; readonly request: ReviewRequest & { readonly phase: "pending" } }

// Read the current site and request in the transaction that records the transition.
export const startReview = (site: ReviewSite, request: ReviewRequest, quota: ReviewerQuota): Start => {
  const problem = siteProblem(site, request)
  if (problem !== null) return refuse(problem)
  if (request.phase === "applied") return refuse("already-applied")
  const { state } = site.attempt
  if (state.kind === "waiting-for-answer") {
    const { questionId, questionRevision } = state
    return { kind: "waiting", reason: "answer", question: { questionId, questionRevision } }
  }
  if (state.kind !== "running") return refuse("attempt-not-running")
  if (request.phase === "pending") return { kind: "waiting", reason: "result" }
  if (quota.kind === "unavailable") return { kind: "waiting", reason: "quota", detail: quota.reason }
  return { kind: "ready", request: { ...request, phase: "pending" } }
}

type Receipt<R> = { readonly key: CommandKey; readonly result: R }
type Apply<F extends Finding, R> =
  | Refusal<SiteProblem | "attempt-not-running" | "wrong-request" | "not-started">
  | { readonly kind: "unchanged"; readonly reason: "duplicate" }
  | {
    readonly kind: "applied"
    readonly request: ReviewRequest & { readonly phase: "applied" }
    readonly result: R
    readonly next: NextReviewStep<F>
  }

// Record the applied request and its continuation together, so a replay cannot continue twice.
export const applyReviewResult = <F extends Finding, R>(
  site: ReviewSite,
  request: ReviewRequest,
  { key, result }: Receipt<R & ReviewReply<F>>,
  policy: ReviewPolicy<F>
): Apply<F, R> => {
  const problem = siteProblem(site, request)
  if (problem !== null) return refuse(problem)
  if (!sameTask(request.key, key) || request.key.attemptId !== key.attemptId || request.key.action !== key.action) return refuse("wrong-request")
  if (result.head !== undefined && result.head !== request.head) return refuse("wrong-head")
  if (request.phase === "applied") return { kind: "unchanged", reason: "duplicate" }
  if (site.attempt.state.kind !== "running") return refuse("attempt-not-running")
  if (request.phase !== "pending") return refuse("not-started")
  return { kind: "applied", request: { ...request, phase: "applied" }, result, next: continueReview(result, policy) }
}
