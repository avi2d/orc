import type { Element } from "gpui-kit"
import { type Card, cardAnswers } from "./agents"
import type { LocalAgents } from "./agents-read"
import type { AgentsActions, Keyed } from "./agents-view"
import { holdsOnTasks } from "./inbox"
import type { InboxAnswers } from "./inbox-view"
import { div } from "gpui-kit"
import { messageMarkdown } from "./message-view"
import { alert, card as notice } from "./nova-orc"
import type { palette } from "./nova-theme"
import { type Thread, threadCards } from "./thread"
import { threadRow } from "./thread-row"
import { whoLabel } from "./thread"
import { ThreadTimeline } from "./thread-timeline"

type Palette = ReturnType<typeof palette>

export const runTimeline = (expandAnswers: boolean): ThreadTimeline => new ThreadTimeline({
  expandAnswers,
  systemEvent: (t, id, task, line) => {
    if (line.kind !== "question" || !line.id?.startsWith(`${task}.run-died.`)) return null
    return notice(t).id(id).px(14).py(12).gap(4).min_w_0().flex_shrink_0()
      .child(div().font_semibold().child("Run failed"))
      .child(messageMarkdown(t, `${id}-reason`, line.text.replace(/^the run on /, "The run on ")))
  }
})

interface ThreadSources {
  readonly timeline: ThreadTimeline
  readonly answers: InboxAnswers
  readonly local: LocalAgents | null
  readonly told: Keyed<Thread> | null
}

export const threadShown = (t: Palette, card: Card | null, act: AgentsActions, from: ThreadSources): ReadonlyArray<Element> => {
  if (card === null) return []
  const answers = cardAnswers(card)
  const asked = answers.map((item) => threadRow(t, whoLabel(item), item.who === "user" ? "user-round" : "bot",
    from.answers.askCard(t, item, (approval) => act.askMerge(card, approval))))
  const task = from.local?.details.find((detail) => detail.id === card.id)
  if (task === undefined) {
    return [alert(t, "thread-none", { tone: "neutral", title: "This run has no task in the backlog", body: "A thread belongs to a backlog task, so this run has none." }), ...asked]
  }
  const told = from.told?.of === task.id ? from.told.reading : { kind: "reading" } as const
  if (told.kind === "reading") return [alert(t, "thread-reading", { tone: "info", title: "Reading the thread", body: `orc backlog thread ${task.id} --json` }), ...asked]
  if (told.kind === "failed") {
    return [alert(t, "thread-failed", { tone: "error", title: "Could not read the thread", body: told.reason, actions: [{ id: "thread-retry", label: "Retry", press: act.retry }] }), ...asked]
  }
  const waitsOn = holdsOnTasks(from.local?.details ?? []).get(task.id)
  const history = threadCards(told.value, task, waitsOn).filter((entry) =>
    !answers.some((item) => {
      if (entry.line.kind === "question" && item.key === `${task.id}/${entry.line.id}`) return true
      if (entry.reply === null) return false
      if (item.action.kind === "overdue-hold") return entry.reply?.kind === "hold"
      if (item.kind !== "hold" || item.asked !== entry.line.at) return false
      if (item.action.kind !== "answer") return false
      const target = item.action.target
      const reply = entry.reply
      return reply?.kind === "hold" ? target.kind === "hold"
        : reply?.kind === "question" && target.kind === "question" && reply.id === target.id
    }))
  if (asked.length === 0 && history.length === 0) {
    return [alert(t, "thread-empty", { tone: "neutral", title: "No thread yet", body: "Questions, answers and notes on this task show here." })]
  }
  return [...from.timeline.rows(t, task.id, history), ...asked]
}
