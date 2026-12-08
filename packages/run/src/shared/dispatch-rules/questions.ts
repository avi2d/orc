import { type AnswerCommand, type Question, type Refusal, type Task, refuse, sameQuestion, sameTask } from "./types"

type AnsweredQuestion = Question & { readonly state: Extract<Question["state"], { readonly kind: "answered" }> }

export interface AnswerReceipt {
  readonly action: AnswerCommand["key"]["action"]
  readonly question: AnsweredQuestion
}

type AnswerResult =
  | Refusal<"wrong-task" | "command-conflict" | "task-changed" | "task-closed" | "question-changed" | "question-not-open" | "wrong-attempt">
  | { readonly kind: "replayed"; readonly receipt: AnswerReceipt }
  | { readonly kind: "accepted"; readonly task: Task; readonly receipt: AnswerReceipt; readonly delivery: AnswerCommand | null }

const sameAnswer = (receipt: AnswerReceipt, command: AnswerCommand): boolean =>
  receipt.action === command.key.action &&
  sameTask(receipt.question, command.key) &&
  receipt.question.attemptId === command.key.attemptId &&
  sameQuestion(receipt.question, command) &&
  receipt.question.state.words === command.words

const releaseAnswered = (task: Task, question: Question): Task => {
  if (task.hold === null) {
    return task
  }
  const questions = task.hold.questions.filter((reference) => !sameQuestion(reference, question))
  if (questions.length === task.hold.questions.length) {
    return task
  }
  return { ...task, revision: task.revision + 1, hold: questions.length === 0 ? null : { ...task.hold, questions } }
}

export const answerQuestion = (
  task: Task,
  expectedTaskRevision: Task["revision"],
  currentQuestion: Question | null,
  command: AnswerCommand,
  priorReceipt: AnswerReceipt | null
): AnswerResult => {
  if (!sameTask(task, command.key)) {
    return refuse("wrong-task")
  }
  if (priorReceipt !== null) {
    return sameAnswer(priorReceipt, command) ? { kind: "replayed", receipt: priorReceipt } : refuse("command-conflict")
  }
  if (task.revision !== expectedTaskRevision) {
    return refuse("task-changed")
  }
  if (task.state.kind === "closed") {
    return refuse("task-closed")
  }
  if (currentQuestion === null || !sameTask(task, currentQuestion) || !sameQuestion(currentQuestion, command)) {
    return refuse("question-changed")
  }
  if (currentQuestion.state.kind !== "open") {
    return refuse("question-not-open")
  }
  if (currentQuestion.attemptId !== command.key.attemptId ||
      (task.state.kind === "assigned" && task.state.attemptId !== currentQuestion.attemptId)) {
    return refuse("wrong-attempt")
  }
  const question: AnsweredQuestion = { ...currentQuestion, state: { kind: "answered", words: command.words } }
  const receipt = { action: command.key.action, question }
  return { kind: "accepted", task: releaseAnswered(task, question), receipt, delivery: task.state.kind === "assigned" ? command : null }
}
