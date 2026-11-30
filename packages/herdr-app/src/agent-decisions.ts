import type { AttentionQueue, DecidedAttention } from "./guard-attention"
import type { TaskDetail } from "./task"
import { askText, type Thread, type ThreadLine } from "./thread"

export interface AgentDecision {
  readonly id: string
  readonly task: string
  readonly title: string
  readonly answer: DecidedAttention["answer"]
}

export const decisionKey = (decision: AgentDecision): string =>
  JSON.stringify([decision.id, decision.answer.at, decision.answer.words])

export const agentDecisions = (tasks: ReadonlyArray<TaskDetail>, decided: AttentionQueue["decided"]): ReadonlyArray<AgentDecision> => {
  const titles = new Map(tasks.map((task) => [task.id, task.title]))
  return decided.flatMap(({ id, task, answer }) => {
    const title = titles.get(task)
    return title === undefined || answer.decider !== "agent" ? [] : [{ id, task, title, answer }]
  }).sort((left, right) => right.answer.at.localeCompare(left.answer.at))
}

interface Replacement {
  readonly question: string
  readonly revision: string
  readonly choices: ReadonlyArray<string>
}

type DecisionAnswer =
  | { readonly kind: "agent"; readonly words: string; readonly replacement: Replacement | null }
  | { readonly kind: "replaced"; readonly words: string; readonly previous: string }

export interface DecisionDetail {
  readonly question: string
  readonly context: string | null
  readonly answer: DecisionAnswer
  readonly reason: string | null
}

const replacementFor = (answer: ThreadLine, ask: ReturnType<typeof askText>): Replacement | null => {
  const replacement = answer.replacement
  if (replacement === undefined) return null
  const choices = Array.from(new Set((replacement.choices ?? ask.options.map((option) => option.text))
    .filter((choice) => choice.trim() !== "" && choice.trim() !== answer.text.trim())))
  return choices.length === 0 ? null : { ...replacement, choices }
}

export const openDecision = (thread: Thread, target: AgentDecision): DecisionDetail | null => {
  if (thread.task !== target.task) return null
  const entries = thread.entries.filter((line) => line.id === target.id).reverse()
  const question = entries.find((line) => line.kind === "question")
  const agent = entries.find((line) => line.kind === "answer" && line.who === "decider" &&
    line.at === target.answer.at && (line.text === target.answer.words || (target.answer.inferred && line.text === target.answer.words + " (attribution inferred)")))
  if (question === undefined || agent === undefined) return null
  const current = entries.find((line) => line.kind === "answer")
  const reason = entries.find((line) => line.kind === "decision" && line.who === "decider")
  const ask = askText(question.text)
  const answer: DecisionAnswer = current?.who === "user"
    ? { kind: "replaced", words: current.answerWords ?? current.text, previous: target.answer.words }
    : { kind: "agent", words: target.answer.words, replacement: current === agent ? replacementFor(agent, ask) : null }
  return { question: ask.question, context: ask.context, answer, reason: reason?.text.replace(/^answered: /, "") ?? null }
}
