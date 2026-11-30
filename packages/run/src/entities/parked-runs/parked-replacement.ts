import { BacklogError, choicesOf, isDeciderAnswer, type ParkedQuestion, type TaskRecord } from "../backlog/index"

interface ParkedReplacement {
  readonly question: string
  readonly revision: string
  readonly choices?: ReadonlyArray<string>
}

export const parkedReplacement = (task: TaskRecord, question: ParkedQuestion): ParkedReplacement | null => {
  const answer = question.answer
  const parked = task.parked
  if (parked === null || (task.state.kind !== "new" && task.state.kind !== "started")
    || answer === null || !isDeciderAnswer(answer) || answer.decider !== "agent"
    || parked.questions.filter((entry) => entry.id === question.id).length !== 1) return null
  const { id, asked, text, options } = question
  const snapshot = [task.spec.id, parked.branch, id, asked, text, choicesOf(question), answer.at, answer.words]
  const revision = new Bun.CryptoHasher("sha256").update(JSON.stringify(snapshot)).digest("hex")
  return { question: id, revision, ...(options === undefined ? {} : {
    choices: options.filter((option) => option.action === undefined).map((option) => option.text)
  }) }
}

export const matchesParkedReplacement = (task: TaskRecord, words: string, revision: string): boolean => {
  const cut = words.indexOf("=")
  if (cut < 0) return false
  const id = words.slice(0, cut)
  const question = task.parked?.questions.find((candidate) => candidate.id === id)
  return question !== undefined && parkedReplacement(task, question)?.revision === revision
}

export const changedParkedAnswer = (id: string): BacklogError =>
  new BacklogError({ detail: id + ": the parked question or answer changed. Open the current decision before replacing its answer." })
