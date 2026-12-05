import { Effect } from "effect"
import { openReviewQuestions, recordDecision, reviewQuestionId, routeTaskItems } from "../../../packages/run/src/entities/attention/index"
import { taskBranch } from "../../../packages/run/src/entities/backlog/index"
import { fixtureTime, type Stage } from "./manifest"
import { machine } from "./seed-config"
import { task, writeTask } from "./seed-task"

const choice = "Use the greenhouse"
const writeQuestion = Effect.fnUntraced(function*(home: string, index: number, asked: string, subject: string, answerAt?: string) {
  const backlog = home + "/backlog"
  const id = "garden-" + index
  const record = task(id, "Plan the garden", subject, asked)
  const question = {
    id: "location", asked, blocks: true, subject,
    text: subject + "\nA) " + choice + "\nB) Use the courtyard",
    options: [
      { text: choice, outcome: "Move the pots indoors." },
      { text: "Use the courtyard", outcome: "Leave the pots outside." }
    ],
    recommendation: choice,
    answer: answerAt === undefined ? null : { words: choice, at: answerAt, decider: "agent" as const, relayedTo: null }
  }
  const parked = { ...record, parked: {
    branch: taskBranch(id), origin: { machine, run: "fixture-garden" }, questions: [question]
  } }
  yield* writeTask(backlog, parked)
  yield* openReviewQuestions(backlog, id, [{ ...question, answer: null }])
  const key = reviewQuestionId(id, question.id, asked)
  if (answerAt === undefined) {
    yield* recordDecision(backlog, key, {
      kind: "escalated", decider: "agent", at: asked, reason: "The owner picks the location.", recommendation: choice
    })
  } else {
    yield* recordDecision(backlog, key, {
      kind: "answered", decider: "agent", at: answerAt, reason: "The greenhouse has the space."
    })
    yield* routeTaskItems(backlog, [parked], answerAt)
  }
  return id
})

export const seedInboxQuestions = Effect.fnUntraced(function*(home: string, stage: Stage) {
  const tasks: string[] = []
  const count = stage === "before" ? 2 : 10
  for (let index = 1; index <= count; index++) {
    const subject = index === 1 ? "Where should the roses go?" : index === 2 ? "Where should the tulips go?" : "Where should pot " + index + " go?"
    tasks.push(yield* writeQuestion(home, index, fixtureTime("inbox-questions", -index), subject))
  }
  return { tasks, runs: [] }
})

export const seedInboxDecision = Effect.fnUntraced(function*(home: string) {
  const id = yield* writeQuestion(home, 1, fixtureTime("inbox-decision", -10),
    "Where should the roses go?", fixtureTime("inbox-decision", -5))
  return { tasks: [id], runs: [] }
})
