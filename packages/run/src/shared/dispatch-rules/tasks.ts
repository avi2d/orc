import { holdsSlot } from "./attempts"
import { type Attempt, type CommandKey, type Question, type Refusal, type Task, refuse, sameTask } from "./types"

interface Placement {
  readonly attemptId: Attempt["attemptId"]
  readonly runnerId: Attempt["runnerId"]
  readonly machine: NonNullable<Task["machine"]>
  readonly prerequisites: "met" | "unmet"
  readonly quota: "available" | "unavailable" | "unconfirmed"
  readonly confirmedFreeSlots: number | null
}

type QuestionStatus = Pick<Question, "homeId" | "taskId" | "state">
type AssignedTask = Task & { readonly state: Extract<Task["state"], { readonly kind: "assigned" }> }
type ReservedAttempt = Attempt & { readonly state: Extract<Attempt["state"], { readonly kind: "reserved" }> }
type ReservationBlock = "task-changed" | "task-not-waiting" | "decision-task" | "no-priority" | "held" |
  "open-question" | "prerequisites-unmet" | "wrong-machine" | "quota-unavailable" | "no-slot"

type Reservation =
  | Refusal<ReservationBlock>
  | { readonly kind: "reserved"; readonly task: AssignedTask; readonly attempt: ReservedAttempt; readonly startKey: CommandKey }

const isOpenFor = (task: Task, question: QuestionStatus): boolean =>
  sameTask(task, question) && question.state.kind === "open"

const placementBlock = (task: Task, placement: Placement, questions: ReadonlyArray<QuestionStatus>): ReservationBlock | null => {
  if (task.priority === null) return "no-priority"
  if (task.hold !== null) return "held"
  if (questions.some((question) => isOpenFor(task, question))) return "open-question"
  if (placement.prerequisites === "unmet") return "prerequisites-unmet"
  if (task.machine !== null && task.machine !== placement.machine) return "wrong-machine"
  if (placement.quota !== "available") return "quota-unavailable"
  if (placement.confirmedFreeSlots === null || !Number.isSafeInteger(placement.confirmedFreeSlots) ||
      placement.confirmedFreeSlots < 1) return "no-slot"
  return null
}

// Read the task, questions, and reserved slots in the transaction that writes the reservation.
export const reserveTask = (
  task: Task,
  expectedRevision: Task["revision"],
  placement: Placement,
  currentQuestions: ReadonlyArray<QuestionStatus>
): Reservation => {
  if (task.revision !== expectedRevision) return refuse("task-changed")
  if (task.state.kind !== "waiting") return refuse("task-not-waiting")
  if (task.kind === "decision") return refuse("decision-task")
  const blocked = placementBlock(task, placement, currentQuestions)
  if (blocked !== null) return refuse(blocked)
  const { homeId, taskId } = task
  const { attemptId, runnerId } = placement
  const identity = { homeId, taskId, attemptId }
  return {
    kind: "reserved",
    task: { ...task, revision: task.revision + 1, state: { kind: "assigned", attemptId } },
    attempt: { schema: "orc.attempt.v1", ...identity, revision: 1, runnerId, state: { kind: "reserved" } },
    startKey: { schema: "orc.command-key.v1", ...identity, action: "start-attempt" }
  }
}

type ClosedState = Extract<Task["state"], { readonly kind: "closed" }>
type ClosedTask = Task & { readonly state: ClosedState; readonly hold: null }
type WithdrawnQuestion = Question & { readonly state: Extract<Question["state"], { readonly kind: "withdrawn" }> }

type Closure =
  | Refusal<"task-changed" | "task-closed" | "attempt-not-finished">
  | { readonly kind: "closed"; readonly task: ClosedTask; readonly withdrawnQuestions: ReadonlyArray<WithdrawnQuestion> }

export const closeTask = (
  task: Task,
  expectedRevision: Task["revision"],
  outcome: Omit<ClosedState, "kind">,
  currentQuestions: ReadonlyArray<Question>,
  attempt: Pick<Attempt, "homeId" | "taskId" | "attemptId" | "state"> | null
): Closure => {
  if (task.revision !== expectedRevision) return refuse("task-changed")
  if (task.state.kind === "closed") return refuse("task-closed")
  if (task.state.kind === "assigned" && (
    attempt === null || !sameTask(task, attempt) || task.state.attemptId !== attempt.attemptId || holdsSlot(attempt)
  )) {
    return refuse("attempt-not-finished")
  }
  return {
    kind: "closed",
    task: { ...task, revision: task.revision + 1, hold: null, state: { kind: "closed", ...outcome } },
    withdrawnQuestions: currentQuestions.filter((question) => isOpenFor(task, question)).map((question) => ({
      ...question,
      state: { kind: "withdrawn", reason: "Task closed" }
    }))
  }
}
