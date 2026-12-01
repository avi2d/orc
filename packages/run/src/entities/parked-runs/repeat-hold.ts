import { nextHold, type Hold, type Parked, type TaskRecord } from "../backlog/index"
import { isBlockingQuestion } from "../review-gate/index"

// A resume hands back only the answers the task already holds, so a resumed run that parks with nothing open and nothing answered during it would end the same way on every beat.
export const repeatsResume = (record: TaskRecord, questions: Parked["questions"], run: string | undefined): boolean => {
  if (record.state.kind !== "started" || record.parked?.origin === undefined || run === record.parked.origin.run) {
    return false
  }
  const started = Date.parse(record.state.started.at)
  const blockingReady = questions.filter(isBlockingQuestion).every((question) => question.answer !== null)
  const fresh = questions.some((question) => question.answer !== null && Date.parse(question.answer.at) >= started)
  return blockingReady && !fresh
}

export const repeatHold = (record: TaskRecord, run: string | undefined, questions: Parked["questions"], at: string): Hold => {
  const answeredBlocking = questions.filter((question) => isBlockingQuestion(question) && question.answer !== null)
  const reason = "run " + (run ?? record.parked?.origin?.run ?? "") + " ended without a new blocking question; it already had the answers to " + answeredBlocking.map((question) => question.id).join(", ") + ", so resuming again would repeat them."
  return nextHold(record.hold, { reason, until: null, questions: [], answer: null, at, repeat: true })
}
