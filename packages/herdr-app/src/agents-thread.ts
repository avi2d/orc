import { type Element, div } from "gpui-kit"
import { type Card, cardAnswers } from "./agents"
import type { LocalAgents } from "./agents-read"
import type { AgentsActions, Keyed } from "./agents-view"
import { type InboxAnswer, holdsOnTasks } from "./inbox"
import type { InboxAnswers, ThreadAskHistory } from "./inbox-view"
import { alert } from "./kit"
import type { palette } from "./palette"
import { type Thread, type ThreadCard, threadCards } from "./thread"
import { type ThreadNavigation, readOnlyThread, threadEntry, threadTimeline } from "./thread-view"

type Palette = ReturnType<typeof palette>

interface ThreadSources {
  readonly answers: InboxAnswers
  readonly threadNavigation: ThreadNavigation
  readonly local: Pick<LocalAgents, "details"> | null
  readonly told: Keyed<Thread> | null
}

const belongsTo = (entry: ThreadCard, item: InboxAnswer): boolean => {
  if (entry.line.kind === "question" && entry.line.id !== null && item.key === `${item.task}/${entry.line.id}`) return true
  if (item.action.kind === "overdue-hold") return entry.reply?.kind === "hold"
  if (item.kind !== "hold" || item.asked !== entry.line.at || item.action.kind !== "answer") return false
  const target = item.action.target
  if (target.kind === "hold") return entry.reply?.kind === "hold"
  return entry.line.kind === "question" && entry.line.id?.endsWith(`/${target.id}`) === true
}

const placeAsks = (history: ReadonlyArray<ThreadCard>, answers: ReadonlyArray<InboxAnswer>) => {
  const settled = new Set(history.flatMap(({ line, questionKey }) =>
    questionKey !== null && (line.kind === "answer" || line.kind === "withdrawn") ? [questionKey] : []))
  const byEntry = new Map<string, InboxAnswer>()
  const unmatched: Array<InboxAnswer> = []
  for (const item of answers) {
    const entry = history.filter((candidate) => belongsTo(candidate, item)).at(-1)
    if (entry === undefined) unmatched.push(item)
    else if (!settled.has(entry.key) && !byEntry.has(entry.key)) byEntry.set(entry.key, item)
  }
  return { byEntry, unmatched }
}

export const threadShown = (t: Palette, card: Card | null, act: Pick<AgentsActions, "askMerge" | "retry">, from: ThreadSources): ReadonlyArray<Element> => {
  if (card === null) return []
  const answers = cardAnswers(card)
  const ask = (item: InboxAnswer, history?: ThreadAskHistory) =>
    from.answers.askCard(t, item, (approval) => act.askMerge(card, approval), history)
  const withoutHistory = (items: ReadonlyArray<InboxAnswer>) =>
    items.length === 0 ? [] : [div().px(12).text_size(12).text_color(t.muted).font_semibold().child("Open asks"), ...items.map((item) => ask(item))]
  const task = from.local?.details.find((detail) => detail.id === card.id)
  if (task === undefined) {
    return [alert(t, "thread-none", { tone: "neutral", title: "This run has no task in the backlog", body: "A thread belongs to a backlog task, so this run has none." }), ...withoutHistory(answers)]
  }
  const told = from.told?.of === task.id ? from.told.reading : { kind: "reading" } as const
  if (told.kind === "reading") return [alert(t, "thread-reading", { tone: "info", title: "Reading the thread", body: `orc backlog thread ${task.id} --json` }), ...withoutHistory(answers)]
  if (told.kind === "failed") {
    return [alert(t, "thread-failed", { tone: "error", title: "Could not read the thread", body: told.reason, actions: [{ id: "thread-retry", label: "Retry", press: act.retry }] }), ...withoutHistory(answers)]
  }
  const waitsOn = holdsOnTasks(from.local?.details ?? []).get(task.id)
  const history = threadCards(told.value, task, waitsOn)
  const { byEntry, unmatched } = placeAsks(history, answers)
  if (unmatched.length === 0 && history.length === 0) {
    return [alert(t, "thread-empty", { tone: "neutral", title: "No thread yet", body: "Questions, answers and notes on this task show here." })]
  }
  const rows = threadTimeline(t, card.key, told.value, history, from.threadNavigation, (entry, jump) => {
    const item = byEntry.get(entry.key)
    return item === undefined ? threadEntry(t, entry, readOnlyThread, { jump }) : ask(item, { entry, jump })
  })
  return [...rows, ...withoutHistory(unmatched)]
}
