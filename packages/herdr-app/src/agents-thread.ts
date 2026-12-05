import { type Context, type Element } from "gpui-kit"
import { type Card, cardAnswers, cardAttention } from "./agents"
import type { LocalAgents } from "./agents-read"
import type { AgentsActions, Keyed, RunThread } from "./agents-view"
import { type InboxEvent, holdsOnTasks } from "./inbox"
import { InboxAnswers, threadBoxes } from "./inbox-view"
import { alert } from "./nova-orc"
import type { palette } from "./nova-theme"
import { threadRunFailure } from "./run-failure"
import { type Thread, threadCards, whoLabel } from "./thread"
import { threadRow } from "./thread-row"
import { ThreadTimeline } from "./thread-timeline"

type Palette = ReturnType<typeof palette>

export const runTimeline = (expandAnswers: boolean): ThreadTimeline => new ThreadTimeline({ expandAnswers })

export class RunThreadAnswers extends InboxAnswers {
  private cards: readonly Card[] | null = null
  private events: readonly InboxEvent[] | null = null

  constructor(reload: (cx: Context) => void) {
    super(reload, threadBoxes)
  }

  syncCards(cx: Context, cards: readonly Card[], events: readonly InboxEvent[]): void {
    if (this.cards === cards && this.events === events) return
    this.cards = cards
    this.events = events
    // An async read can lose the view scope that native inputs need.
    this.sync(cx, [...cards.flatMap(cardAttention), ...events])
  }
}

interface ThreadSources {
  readonly timeline: ThreadTimeline
  readonly answers: InboxAnswers
  readonly local: LocalAgents | null
  readonly told: Keyed<Thread> | null
}

const threadRows = (rows: ReadonlyArray<Element>): RunThread => ({ rows, explainsFailure: false })

export const threadShown = (t: Palette, card: Card | null, act: Pick<AgentsActions, "askMerge" | "retry">, from: ThreadSources): RunThread => {
  if (card === null) return threadRows([])
  const events = [...from.answers.items.values()].filter(item =>
    item.kind === "event" && item.task === card.id && (
      item.action.kind !== "run-died" || card.runId === null ||
      item.action.failure.details.split("\n").some(line => line.startsWith(`The agent log of run ${card.runId} stays on `))
    ))
  const answers = [...cardAnswers(card), ...events]
  const askBody = (item: (typeof answers)[number]) => from.answers.askCard(t, item, (approval) => act.askMerge(card, approval))
  const askRow = (item: (typeof answers)[number]) => threadRow(t, whoLabel(item), item.who === "user" ? "user-round" : "bot", askBody(item))
  const task = from.local?.details.find((detail) => detail.id === card.id)
  if (task === undefined) {
    return threadRows([alert(t, "thread-none", { tone: "neutral", title: "This run has no task in the backlog", body: "A thread belongs to a backlog task, so this run has none." }), ...answers.map(askRow)])
  }
  const told = from.told?.of === task.id ? from.told.reading : { kind: "reading" } as const
  if (told.kind === "reading") return threadRows([alert(t, "thread-reading", { tone: "info", title: "Reading the thread", body: `orc backlog thread ${task.id} --json` }), ...answers.map(askRow)])
  if (told.kind === "failed") {
    return threadRows([alert(t, "thread-failed", { tone: "error", title: "Could not read the thread", body: told.reason, actions: [{ id: "thread-retry", label: "Retry", press: act.retry }] }), ...answers.map(askRow)])
  }
  const waitsOn = holdsOnTasks(from.local?.details ?? []).get(task.id)
  const cards = threadCards(told.value, task, waitsOn)
  const questionKeys = new Set(cards.flatMap(({ line }) =>
    line.kind === "question" && line.id !== null ? [`${task.id}/${line.id}`] : []))
  const liveEvents = new Map(answers.flatMap((item) =>
    item.action.kind === "run-died" && questionKeys.has(item.key)
      ? [[item.action.id, () => askBody(item)] as const] : []))
  const otherAsks = answers.filter(item => item.action.kind !== "run-died" || !liveEvents.has(item.action.id))
  const history = cards.filter((entry) => {
    const reply = entry.reply
    return reply === null || !otherAsks.some((item) => {
      if (item.key === `${task.id}/${entry.line.id}`) return true
      if (item.action.kind === "overdue-hold") return reply.kind === "hold"
      if (item.kind !== "hold" || item.asked !== entry.line.at || item.action.kind !== "answer") return false
      const target = item.action.target
      return reply.kind === "hold" ? target.kind === "hold" : target.kind === "question" && reply.id === target.id
    })
  })
  if (answers.length === 0 && history.length === 0) {
    return threadRows([alert(t, "thread-empty", { tone: "neutral", title: "No thread yet", body: "Questions, answers and notes on this task show here." })])
  }
  return {
    rows: [...from.timeline.rows(t, task.id, history, undefined, liveEvents), ...otherAsks.map(askRow)],
    explainsFailure: card.standing.status === "Failed" && history.some(({ line, key }) =>
      threadRunFailure(task.id, line)?.reason === card.where &&
      !history.some(({ line: later, questionKey }) => later.kind === "answer" && questionKey === key))
  }
}
