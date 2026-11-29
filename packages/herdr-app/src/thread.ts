import type { AnswerTarget, TaskDetail } from "./task"

export const threadWhos = ["user", "decider", "worker", "beat"] as const
export const threadKinds = ["hold", "question", "decision", "answer", "delivered", "withdrawn", "note"] as const

export interface ThreadLine {
  readonly at: string | null
  readonly who: typeof threadWhos[number]
  readonly kind: typeof threadKinds[number]
  readonly id: string | null
  readonly text: string
  readonly holdId?: string
}

export interface Thread {
  readonly task: string
  readonly entries: ReadonlyArray<ThreadLine>
}

export interface AskOption {
  readonly letter: string
  readonly text: string
  readonly picture: string | null
  readonly outcome?: string
  readonly action?: "write-answer" | "wait"
}

export interface AskText {
  readonly context: string | null
  readonly question: string
  readonly options: ReadonlyArray<AskOption>
}

export interface ThreadCard {
  readonly key: string
  readonly line: ThreadLine
  readonly what: string
  readonly ask: AskText | null
  readonly questionKey: string | null
  readonly holdKey?: string
  readonly reply: AnswerTarget | null
  readonly waitsOn: ReadonlyArray<string>
}

const whoLabels: Readonly<Record<ThreadLine["who"], string>> = { user: "Captain", decider: "Decider", worker: "Worker", beat: "Beat" }
const kindLabels: Readonly<Record<ThreadLine["kind"], string>> = {
  hold: "Hold", question: "Question", decision: "Decision", answer: "Answer", delivered: "Delivered", withdrawn: "Withdrawn", note: "Note"
}

export const whoLabel = (line: Pick<ThreadLine, "who">): string => whoLabels[line.who]

export type OptionShape = { readonly kind: "tile"; readonly picture: string } | { readonly kind: "button" }

export const optionShape = (option: AskOption): OptionShape => option.picture === null ? { kind: "button" } : { kind: "tile", picture: option.picture }

const optionLine = /^([A-Z])\) (.*?)(?: \(picture: (.+)\))?$/

// orc_ask folds its context and options into the question's text, and the thread carries only that text.
export const askText = (text: string): AskText => {
  const lines = text.split("\n")
  const options: Array<AskOption> = []
  while (lines.length > 1) {
    const found = optionLine.exec(lines.at(-1) ?? "")
    if (found === null) break
    const [, letter, option] = found
    // RegExpExecArray types every group as string, yet the unmatched optional picture group is undefined, which only at() admits.
    options.unshift({ letter, text: option, picture: found.at(3) ?? null })
    lines.pop()
  }
  const lettered = options.every((option, index) => option.letter === String.fromCharCode(65 + index))
  const body = lettered ? lines : text.split("\n")
  const context = body.findIndex((line) => line.startsWith("Context: "))
  return {
    context: context === -1 ? null : body.slice(context).join("\n").slice("Context: ".length),
    question: (context === -1 ? body : body.slice(0, context)).join("\n"),
    options: lettered ? options : []
  }
}

// A hold question's id carries its hold generation, and a parked question's id is the attention item id task.question.asked.
const questionIdOf = (id: string): string | null => {
  const held = /^hold-\d+\/(.+)$/.exec(id)?.[1]
  if (held !== undefined) return held
  const parts = id.split(".")
  return parts.length === 3 ? parts[1] ?? null : null
}

interface KeyedLine {
  readonly key: string
  readonly line: ThreadLine
}

const keyedLines = (thread: Thread): ReadonlyArray<KeyedLine> => {
  const occurrences = new Map<string, number>()
  return thread.entries.map((line, index) => {
    const base = line.kind === "question" && line.id !== null ? `question-${line.id}`
      : line.kind === "hold" ? line.holdId ?? (line.at === null ? `event-${index}` : `hold-${line.at}`) : `event-${index}`
    const occurrence = occurrences.get(base) ?? 0
    occurrences.set(base, occurrence + 1)
    return { line, key: occurrence === 0 ? base : `duplicate-${occurrence}-${base}` }
  })
}

const questionKeys = (events: ReadonlyArray<KeyedLine>): ReadonlyMap<string, string> =>
  new Map(events.flatMap(({ key, line }) => line.kind === "question" && line.id !== null ? [[line.id, key]] : []))

const settledQuestionIds = (thread: Thread): ReadonlySet<string> =>
  new Set(thread.entries.flatMap((line) => (line.kind === "answer" || line.kind === "withdrawn") && line.id !== null ? [line.id] : []))

const questionReply = (line: ThreadLine, settled: ReadonlySet<string>): AnswerTarget | null => {
  if (line.kind !== "question" || line.id === null || settled.has(line.id) || (line.who !== "user" && line.who !== "worker")) return null
  const id = questionIdOf(line.id)
  return id === null ? null : { kind: "question", id }
}

const currentBareHold = (events: ReadonlyArray<KeyedLine>, hold: TaskDetail["hold"]): string | undefined =>
  hold !== null && hold.answer === null && hold.questions.length === 0
    ? events.filter(({ line }) => line.kind === "hold" && line.at === hold.at).at(-1)?.key
    : undefined

export interface DecidedLine {
  readonly key: string
  readonly what: string
  readonly words: string
}

export interface AgentDecidedLine extends DecidedLine {
  readonly basis: string | null
}

export interface ThreadDecisions {
  readonly owner: ReadonlyArray<DecidedLine>
  readonly agent: ReadonlyArray<AgentDecidedLine>
}

const lineWhat = (line: ThreadLine): string => {
  const question = line.id === null ? null : questionIdOf(line.id)
  const related = question ?? (line.kind === "hold" ? null : line.holdId)
  return related == null ? kindLabels[line.kind] : `${kindLabels[line.kind]} ${related}`
}

const decidedLine = ({ line, key }: KeyedLine): DecidedLine => ({ key, what: lineWhat(line), words: line.text })

export const threadDecisions = (thread: Thread): ThreadDecisions => {
  const events = keyedLines(thread)
  const isAgentDecision = (line: ThreadLine): boolean => line.kind === "decision" && line.who === "decider"
  const agentAnswers = events.filter(({ line }) => line.kind === "answer" && line.who === "decider")
  const answered = new Set(agentAnswers.map(({ line }) => line.id))
  const basisOf = (answer: ThreadLine): string =>
    thread.entries.filter((line) => isAgentDecision(line) && line.id !== null && line.id === answer.id).at(-1)?.text ?? "Not recorded"
  return {
    owner: events.filter(({ line }) => line.kind === "answer" && line.who === "user").map(decidedLine),
    agent: [
      ...agentAnswers.map((event) => ({ ...decidedLine(event), basis: basisOf(event.line) })),
      ...events.filter(({ line }) => isAgentDecision(line) && !answered.has(line.id)).map((event) => ({ ...decidedLine(event), basis: null }))
    ]
  }
}

export const threadCards = (thread: Thread, task: Pick<TaskDetail, "hold" | "state">, waitsOn: ReadonlyArray<string> = []): ReadonlyArray<ThreadCard> => {
  const events = keyedLines(thread)
  const questions = questionKeys(events)
  const holds = new Map(events.flatMap(({ key, line }) => line.kind === "hold" && line.holdId !== undefined ? [[line.holdId, key]] : []))
  const settled = settledQuestionIds(thread)
  const open = task.state.status !== "closed"
  const held = open ? currentBareHold(events, task.hold) : undefined
  return events.map(({ key, line }) => {
    const isQuestion = line.kind === "question"
    const holdKey = line.kind === "hold" || line.holdId === undefined ? undefined : holds.get(line.holdId)
    return {
      key,
      line,
      what: lineWhat(line),
      ask: isQuestion ? askText(line.text) : null,
      questionKey: !isQuestion && line.id !== null ? questions.get(line.id) ?? null : null,
      ...(holdKey === undefined ? {} : { holdKey }),
      reply: !open ? null : key === held ? waitsOn.length === 0 ? { kind: "hold" } : null : questionReply(line, settled),
      waitsOn: key === held ? waitsOn : []
    }
  })
}
