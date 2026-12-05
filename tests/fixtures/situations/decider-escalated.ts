import { Effect } from "effect"
import { taskBranch } from "../../../packages/run/src/entities/backlog/index"
import { openReviewQuestions, recordDecision, reviewQuestionId } from "../../../packages/run/src/entities/attention/index"
import { fixtureTime, situations, type Stage } from "./manifest"
import { machine } from "./seed-config"
import { writeRun } from "./seed-run"
import { task, writeTask } from "./seed-task"

const context = [
  "The spring catalogue is ready. The launch date has not been agreed.",
  "The print room needs a date before it can schedule the mailing. Garden clubs have already put the announced date on their calendars.",
  "The digital catalogue can go live early without affecting print. This would mean sending a separate notice to readers who signed up for the launch.",
  "Both options leave the same prices in place."
].join("\n\n")

export const seedEscalation = Effect.fnUntraced(function*(home: string, stage: Stage,
  fixture: "decider-escalated" | "thread-answered" = "decider-escalated") {
  const at = (minutes: number) => fixtureTime(fixture, minutes)
  const saved = fixture === "thread-answered"
  const { task: taskId, run: id } = situations[fixture]
  const backlog = home + "/backlog"
  const record = task(taskId, "Publish the spring catalogue", "Prepare the next catalogue for publication.", at(-85))
  const question = {
    id: "publish-date", asked: at(-19), blocks: true, answer: null,
    subject: "When should the spring catalogue go live?",
    text: context,
    options: [
      { text: "Keep the announced date", outcome: "Publish on the date readers already expect." },
      { text: "Publish early", outcome: "Change the date and send readers a new notice." }
    ],
    recommendation: "Keep the announced date"
  }
  const branch = taskBranch(record.spec.id)
  const stored = saved ? {
    ...question,
    text: [question.subject, ...question.options.map(({ text }, index) => String.fromCharCode(65 + index) + ") " + text)].join("\n"),
    answer: stage === "before" ? null : { words: "Publish early", at: at(-10), decider: "owner" as const, relayedTo: null }
  } : question
  yield* writeTask(backlog, { ...record, parked: { branch, origin: { machine, run: id }, questions: [stored] } })
  if (stored.answer === null) yield* openReviewQuestions(backlog, record.spec.id, [stored])
  if (!saved && stage === "after") {
    yield* recordDecision(backlog, reviewQuestionId(record.spec.id, question.id, question.asked), {
      kind: "escalated", decider: "agent", at: at(-5),
      reason: "The owner sets the public launch date.", recommendation: question.recommendation
    })
  }
  const run = yield* writeRun(home, record, {
    id, branch, started: at(-31), end: saved ? { status: "running" } : { status: "stopped", ended: at(-18), reason: "Waiting for a launch date." },
    log: question.text
  })
  return { tasks: [record.spec.id], runs: [run] }
})
