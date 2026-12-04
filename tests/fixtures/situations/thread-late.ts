import { Effect } from "effect"
import { taskBranch } from "../../../packages/run/src/entities/backlog/index"
import { openReviewQuestions } from "../../../packages/run/src/entities/attention/index"
import { fixtureTime, type Stage, situations } from "./manifest"
import { machine } from "./seed-config"
import { writeRun } from "./seed-run"
import { task, writeTask } from "./seed-task"
import reply from "./replies/thread-late.json" with { type: "json" }

const at = (minutes: number) => fixtureTime("thread-late", minutes)

export const seedLateAnswer = Effect.fnUntraced(function*(home: string, stage: Stage) {
  const backlog = home + "/backlog"
  const record = task(situations["thread-late"].task, "Add a printable plant label", "Print the plant name and its watering schedule on one label.", at(-52))
  const id = situations["thread-late"].run
  const branch = taskBranch(record.spec.id)
  const question = { id: "label-size", text: reply.question, asked: at(-14), blocks: true }
  const ownerAnswer = { words: reply.answer, at: at(-4), decider: "owner" as const, relayedTo: null }
  yield* writeTask(backlog, {
    ...record,
    parked: {
      branch, origin: { machine, run: id },
      questions: [{ ...question, answer: stage === "after" ? ownerAnswer : null }]
    }
  })
  if (stage === "before") yield* openReviewQuestions(backlog, record.spec.id, [question])
  const run = yield* writeRun(home, record, {
    id, branch, started: at(-28), end: { status: "stopped", ended: at(-12), reason: "Stopped while waiting for a label size." },
    log: reply.question + "\nThe run stopped while waiting for an answer."
  })
  return { tasks: [record.spec.id], runs: [run] }
})
