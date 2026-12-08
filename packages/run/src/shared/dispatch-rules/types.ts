import type { Effect } from "effect"
import type { AdapterRequestV1, AdapterResponseV1, decodeAttempt, decodeQuestion, decodeTask } from "../dispatch-contract/index"

export type Task = Effect.Success<ReturnType<typeof decodeTask>>
export type Attempt = Effect.Success<ReturnType<typeof decodeAttempt>>
export type Question = Effect.Success<ReturnType<typeof decodeQuestion>>
export type AnswerCommand = Extract<typeof AdapterRequestV1.Type.commands[number], { readonly kind: "answer-question" }>
export type CommandKey = AnswerCommand["key"]
export type Reading = typeof AdapterResponseV1.Type.observations[number]["reading"]
export type TaskRef = Pick<Task, "homeId" | "taskId">
export type AttemptRef = Pick<Attempt, keyof TaskRef | "attemptId">
type QuestionRef = Pick<Question, "questionId" | "questionRevision">

export interface Refusal<Reason extends string> {
  readonly kind: "refused"
  readonly reason: Reason
}

export const refuse = <Reason extends string>(reason: Reason): Refusal<Reason> => ({ kind: "refused", reason })

export const sameTask = (left: TaskRef, right: TaskRef): boolean =>
  left.homeId === right.homeId && left.taskId === right.taskId

export const sameQuestion = (left: QuestionRef, right: QuestionRef): boolean =>
  left.questionId === right.questionId && left.questionRevision === right.questionRevision
