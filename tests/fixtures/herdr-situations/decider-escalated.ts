import { Effect } from "effect"
import { taskBranch } from "../../../packages/run/src/entities/backlog/index"
import { openReviewQuestions, recordDecision, reviewQuestionId } from "../../../packages/run/src/entities/attention/index"
import { fixtureTime, situations, type Stage } from "./manifest"
import { machine } from "./seed-config"
import { writeRun } from "./seed-run"
import { task, writeTask } from "./seed-task"

const at = (minutes: number) => fixtureTime("decider-escalated", minutes)

export const seedEscalation = Effect.fnUntraced(function*(home: string, stage: Stage) {
  const backlog = home + "/backlog"
  const record = task(situations["decider-escalated"].task, "Publish the spring catalogue", "Prepare the next catalogue for publication.", at(-85))
  const question = {
    id: "publish-date", asked: at(-19), blocks: true, answer: null,
    subject: "When should the spring catalogue go live?",
    text: "The spring catalogue is ready. The launch date has not been agreed.",
    options: [
      { text: "Keep the announced date", outcome: "Publish on the date readers already expect." },
      { text: "Publish early", outcome: "Change the date and send readers a new notice." }
    ],
    recommendation: "Keep the announced date"
  }
  const id = situations["decider-escalated"].run
  const branch = taskBranch(record.spec.id)
  yield* writeTask(backlog, { ...record, parked: { branch, origin: { machine, run: id }, questions: [question] } })
  yield* openReviewQuestions(backlog, record.spec.id, [question])
  if (stage === "after") {
    yield* recordDecision(backlog, reviewQuestionId(record.spec.id, question.id, question.asked), {
      kind: "escalated", decider: "agent", at: at(-5),
      reason: "The owner sets the public launch date.", recommendation: question.recommendation
    })
  }
  const run = yield* writeRun(home, record, {
    id, branch, started: at(-31), end: { status: "stopped", ended: at(-18), reason: "Waiting for a launch date." },
    log: question.text
  })
  return { tasks: [record.spec.id], runs: [run] }
})
