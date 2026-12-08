import { type Attempt, type AttemptRef, type Reading, type Refusal, refuse, sameQuestion, sameTask } from "./types"

type AttemptState = Attempt["state"]
type ObservedState = Exclude<AttemptState, { readonly kind: "reserved" }>
type ValueReading = Extract<Reading, { readonly value: unknown }>

export type AttemptReading =
  | (Omit<ValueReading, "value"> & { readonly value: AttemptRef & { readonly state: ObservedState } })
  | Exclude<Reading, ValueReading>

type ReconciledAttempt =
  | Refusal<"attempt-changed" | "wrong-attempt" | "invalid-transition">
  | { readonly kind: "unchanged"; readonly reason: "stale" | "unknown" | "unsupported" | "out-of-order" | "same-state" }
  | { readonly kind: "updated"; readonly attempt: Attempt }

export const holdsSlot = (attempt: Pick<Attempt, "state">): boolean => attempt.state.kind !== "finished"

const sameState = (current: AttemptState, next: ObservedState): boolean => {
  switch (next.kind) {
    case "queued": return current.kind === "queued" && current.queueId === next.queueId
    case "running": return current.kind === "running"
    case "waiting-for-answer": return current.kind === "waiting-for-answer" && sameQuestion(current, next)
    case "finished": return current.kind === "finished" && current.outcome === next.outcome && current.reason === next.reason
  }
}

const mayAdvance = (current: AttemptState, next: ObservedState): boolean => {
  if (current.kind === "finished") {
    return false
  }
  if (next.kind === "queued") {
    return current.kind === "reserved"
  }
  if (current.kind === "waiting-for-answer" && next.kind === "waiting-for-answer" && current.questionId === next.questionId) {
    return next.questionRevision > current.questionRevision
  }
  return true
}

export const reconcileAttempt = (
  attempt: Attempt,
  expectedRevision: Attempt["revision"],
  lastObservedAt: ValueReading["observedAt"] | null,
  reading: AttemptReading
): ReconciledAttempt => {
  if (attempt.revision !== expectedRevision) {
    return refuse("attempt-changed")
  }
  if (reading.status !== "fresh") {
    return { kind: "unchanged", reason: reading.status }
  }
  const { value, observedAt } = reading
  if (!sameTask(attempt, value) || attempt.attemptId !== value.attemptId) {
    return refuse("wrong-attempt")
  }
  if (lastObservedAt !== null && observedAt <= lastObservedAt) {
    return { kind: "unchanged", reason: "out-of-order" }
  }
  if (sameState(attempt.state, value.state)) {
    return { kind: "unchanged", reason: "same-state" }
  }
  if (!mayAdvance(attempt.state, value.state)) {
    return refuse("invalid-transition")
  }
  return { kind: "updated", attempt: { ...attempt, revision: attempt.revision + 1, state: value.state } }
}
