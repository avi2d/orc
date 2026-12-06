import { type AsyncContext, type Context, type Element, View, div } from "gpui-kit"
import { ScrollHandle, v_flex } from "gpui-base"
import { openOverlay } from "herdr"
import { decisionPage, decisionsGroup, inboxGroupLabel, inboxWidth } from "../../src/agent-decisions-view"
import { DecisionReview } from "../../src/decision-review"
import { runMerge } from "../../src/agents-merge"
import { listenFor } from "../../src/ask-view"
import type { InboxApproval } from "../../src/inbox"
import { type InboxDocuments, inboxRefreshMs, readInbox } from "../../src/inbox-read"
import { InboxScroll, inboxGap, inboxPadding } from "../../src/inbox-scroll"
import { InboxAnswers } from "../../src/inbox-view"
import type { Reading } from "../../src/orc-read"
import { palette } from "../../src/nova-theme"
import { novaText } from "../../src/nova-surfaces"
import { nova, space } from "../../src/nova-tokens"
import { refreshWhenShown, reloadNow } from "../../src/views"

export default class OrcInbox extends View {
  reading: Reading<InboxDocuments> = { kind: "reading" }
  visible = false
  lastRead = 0
  busy = false
  stale = false
  answers = new InboxAnswers((cx) => reloadNow(cx, this))
  decisionReview = new DecisionReview((cx) => reloadNow(cx, this))
  merging: InboxApproval | null = null

  scroll = ScrollHandle.new()
  window = new InboxScroll()
  load = async (): Promise<Reading<InboxDocuments>> => {
    const [, reading] = await Promise.all([this.decisionReview.seen.read(), readInbox()])
    return reading
  }

  override init(_props: unknown, cx: AsyncContext): void {
    refreshWhenShown("orc-inbox", inboxRefreshMs, cx, this)
    cx.timer.every(150, (tick) => this.tick(tick))
    cx.spawn((task) => listenFor("merge", () => this.merge(task)))
  }

  tick(cx: Context): void {
    this.decisionReview.acknowledge(cx)
    if (this.reading.kind !== "ok") return
    this.answers.sync(cx, this.reading.value.items)
    if (this.visible && this.window.leftDrawnBand(this.scroll)) cx.notify()
  }

  askMerge(item: InboxApproval): void {
    this.merging = item
    openOverlay({
      mod: "confirm",
      kind: "dialog",
      width: 420,
      height: 180,
      props: { title: `Merge the pull request for ${item.task}?`, detail: "This squashes the pull request into its base branch.", command: { name: "orc-inbox.merge" } }
    })
  }

  merge(cx: Context): void {
    const item = this.merging
    this.merging = null
    if (item === null || this.answers.busy(item.key)) return
    this.answers.sent.set(item.key, { kind: "sending" })
    cx.spawn((task) => runMerge(item.task).then((problem) => {
      if (problem === null) {
        this.answers.sent.delete(item.key)
        this.answers.recorded.add(item.key)
      } else {
        this.answers.sent.set(item.key, { kind: "failed", reason: problem })
      }
      reloadNow(task, this)
      task.notify()
    }))
    cx.notify()
  }

  render(): Element {
    const t = palette()
    const root = v_flex().id("root").size_full().min_w_0().bg(t.background).text_size(13).text_color(t.foreground)
    const detail = decisionPage(t, this.decisionReview)
    if (detail !== null) {
      return root.child(v_flex().id("decision-scroll").flex_1().min_h_0().items_center().overflow_y_scrollbar().p(inboxPadding).child(detail))
    }
    const column = (content: Iterable<Element>): Element =>
      root.child(v_flex().id("items").flex_1().min_h_0().items_center().overflow_y_scrollbar().track_scroll(this.scroll).p(inboxPadding)
        .child(v_flex().w_full().max_w(inboxWidth).gap(inboxGap)
          .child(v_flex().gap(space(1))
            .child(novaText("Inbox", "base", "semibold").text_size(nova.size["2xl"]).line_height(`${nova.lineHeight["2xl"]}px`))
            .child(novaText("Answer questions that need you. Review decisions already made.").text_color(t.muted)))
          .children(content)))
    if (this.reading.kind === "failed") return column([div().text_color(t.blocked).child(this.reading.reason)])
    if (this.reading.kind === "reading") return column([div().text_color(t.muted).child("Reading the inbox")])
    const { items, decisions } = this.reading.value
    const row = this.window.rows(this.scroll, items)
    return column([
      inboxGroupLabel(t, "Waiting on you", items.length),
      ...(items.length === 0 ? [div().text_color(t.muted).child("No task awaits you")] : items.map((item) =>
        row(item.key, () => this.answers.item(t, item, (approval) => this.askMerge(approval))))),
      decisionsGroup(t, this.decisionReview.unseen(decisions), this.decisionReview)
    ])
  }
}
