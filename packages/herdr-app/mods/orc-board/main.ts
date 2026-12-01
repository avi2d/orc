import { type AsyncContext, type Context, type Element, type FocusHandle, View, div } from "gpui-kit"
import { ScrollHandle, h_flex, v_flex } from "gpui-base"
import { run } from "herdr"
import { type BoardSelection, openInbox, readBoardSelection, refreshWhenShown, selectBoardTask } from "../../src/views"
import { type BoardTask, type Lane, type LaneView, type QueuedRun, cardBox, cardHeight, clampedLaneView, clickedSelection, kindLabel, laneJump, lanes, panelCommand, queueLine, tasksInLane, titleClip, wheelOffset } from "../../src/board"
import { type BoardDocuments, readBoard } from "../../src/board-read"
import { boardQueue } from "../../src/guard-board"
import { type Reading, readJson } from "../../src/orc-read"
import { novaDisclosureTrigger } from "../../src/nova-controls"
import { button, tab } from "../../src/nova-orc"
import { novaBadge, novaCardFrame, novaDivider, novaHighlight } from "../../src/nova-surfaces"
import { nova } from "../../src/nova-tokens"
import { palette } from "../../src/nova-theme"

type Palette = ReturnType<typeof palette>
const taskBlock = "orc-task"
const laneWidth = { folded: 160, open: 260 } as const

const perLane = <T>(make: () => T): Record<Lane, T> =>
  ({ Backlog: make(), Planned: make(), "Awaiting you": make(), Running: make(), Done: make() })

const sameSelection = (left: BoardSelection | null, right: BoardSelection): boolean =>
  left !== null && left.task === right.task && left.revision === right.revision

export default class OrcBoard extends View {
  reading: Reading<BoardDocuments> = { kind: "reading" }
  queue: Reading<ReadonlyArray<QueuedRun>> = { kind: "reading" }
  project: string | null = null
  folded = new Set<Lane>(["Backlog", "Done"])
  visible = false
  lastRead = 0
  busy = false
  lastQueueRead = 0
  queueBusy = false
  scrolls = perLane(() => ScrollHandle.new())
  focus: Record<Lane, FocusHandle> | null = null
  views = new Map<Lane, LaneView>()
  panelShown: boolean | null = null
  focusHandle: FocusHandle | null = null

  private missingSelection: BoardSelection | null = null

  load = async (): Promise<Reading<BoardDocuments>> => {
    const selected = readBoardSelection()
    const reading = await readBoard()
    if (!sameSelection(selected, readBoardSelection())) return reading
    const missing = selected.task !== null && reading.kind === "ok"
      && !reading.value.backlog.tasks.some((task) => task.id === selected.task)
    if (!missing) {
      this.missingSelection = null
    } else if (sameSelection(this.missingSelection, selected)) {
      this.missingSelection = null
      selectBoardTask(null)
    } else {
      this.missingSelection = selected
    }
    return reading
  }

  loadQueue = (): Promise<Reading<ReadonlyArray<QueuedRun>>> => readJson("orc", ["runs", "--json"], boardQueue)

  reloadQueue(cx: Context): void {
    if (this.queueBusy) return
    this.queueBusy = true
    this.lastQueueRead = Date.now()
    cx.spawn((task) => this.loadQueue().then((queue) => {
      this.queue = queue
      this.queueBusy = false
      task.notify()
    }))
  }

  override init(_props: unknown, cx: AsyncContext): void {
    this.focus = perLane(() => cx.focus_handle())
    this.focusHandle = cx.focus_handle()
    refreshWhenShown("orc-board", 10_000, cx, this)
    cx.timer.every(1000, (tick) => {
      if (!this.visible || Date.now() - this.lastQueueRead < 10_000) return
      this.reloadQueue(tick)
    })
    if (this.visible) this.reloadQueue(cx)
  }

  selected(): string | null {
    return readBoardSelection().task
  }

  syncPanel(): void {
    const selected = this.selected()
    const command = panelCommand(selected, this.panelShown)
    if (command !== null) {
      this.panelShown = selected !== null
      run(command, { id: taskBlock })
    }
  }

  closeOnEscape(element: Element): Element {
    if (this.focusHandle === null) return element
    return element.track_focus(this.focusHandle).on_key_down((event, cx) => {
      if (event.key !== "escape" || this.selected() === null) return
      selectBoardTask(null)
      cx.stop_propagation()
    })
  }

  toggle(cx: Context, lane: Lane): void {
    if (this.folded.has(lane)) this.folded.delete(lane)
    else this.folded.add(lane)
    cx.notify()
  }

  render(): Element {
    this.syncPanel()
    const t = palette()
    const root = this.closeOnEscape(v_flex().id("root").size_full().bg(t.background).text_size(13).text_color(t.foreground))
    if (this.reading.kind === "failed") return root.child(div().p(16).text_color(t.blocked).child(this.reading.reason))
    if (this.reading.kind === "reading") return root.child(div().p(16).text_color(t.muted).child("Reading the backlog"))
    const { backlog, awaiting } = this.reading.value
    const queued = this.queue.kind === "ok" ? this.queue.value : []
    const filters = h_flex().id("filters").gap(4).px(12).py(8).flex_wrap().items_center()
      .child(div().text_color(t.dim).child("Project"))
      .child(tab(t, "project-all", "All", this.project === null, (cx) => { this.project = null; cx.notify() }))
      .children((backlog.projects ?? []).map((project) => tab(t, `project-${project}`, project, this.project === project, (cx) => { this.project = project; cx.notify() })))
    return root.child(filters)
      .children(backlog.projects === null ? [div().px(12).text_color(t.blocked).child("Projects could not be read")] : [])
      .children(this.queue.kind === "failed" ? [div().px(12).text_color(t.blocked).child("Queue could not be read")] : [])
      .child(h_flex().id("lanes").flex_1().min_h_0().min_w_0().overflow_x_scroll()
        .children(lanes.map((lane) => this.lane(t, lane, tasksInLane(backlog.tasks, lane, this.project, awaiting), queued))))
  }

  count(t: Palette, lane: Lane, count: number): Element {
    if (lane !== "Awaiting you") return div().text_color(t.muted).child(String(count))
    return button(t, "inbox-count", String(count), "ghost", 24, openInbox).px(4).accessibility_label(`Open Inbox, ${count} awaiting you`)
  }

  lane(t: Palette, lane: Lane, tasks: ReadonlyArray<BoardTask>, queued: ReadonlyArray<QueuedRun>): Element {
    const folded = this.folded.has(lane)
    const fold = novaDisclosureTrigger(t.mode, `toggle-${lane}`, lane, div().min_w_0().truncate().child(lane), !folded,
      cx => this.toggle(cx, lane)).flex_1().min_w_0()
    const header = h_flex().id(`header-${lane}`).h(44).flex_none().px(8).gap(6).items_center().child(fold).child(this.count(t, lane, tasks.length))
    const column = novaDivider(t.mode, v_flex().id(`lane-${lane}`).h_full().min_h_0().flex_shrink_0().w(folded ? laneWidth.folded : laneWidth.open), "right")
      .child(header)
    if (folded) return column
    const waiting = tasks.map((task) => queueLine(queued, task.id))
    const heights = waiting.map(cardHeight)
    const view = (): LaneView => clampedLaneView(this.views.get(lane) ?? { offsetPx: 0, heightPx: 0 }, heights)
    const focus = this.focus?.[lane]
    const keyed = focus === undefined ? column : column.track_focus(focus)
      .on_mouse_down("left", () => focus.focus())
      .on_key_down((event, cx) => {
        const jump = laneJump(event.key, view(), heights)
        if (jump === null) return
        this.scrolls[lane].scroll_to_item(jump.item)
        this.views.set(lane, { ...view(), offsetPx: jump.offsetPx })
        cx.stop_propagation()
      })
    return keyed.child(v_flex().id(`cards-${lane}`).flex_1().min_h_0().overflow_y_scrollbar().track_scroll(this.scrolls[lane])
      .p(cardBox.padPx).gap(cardBox.gapPx)
      .on_size_change((size) => this.views.set(lane, clampedLaneView({ ...view(), heightPx: size.height }, heights)))
      .on_scroll_wheel((event) => this.views.set(lane, { ...view(), offsetPx: wheelOffset(view(), heights, event.delta.y) }))
      .children(tasks.map((task, index) => this.card(t, task, waiting[index] ?? null))))
  }

  card(t: Palette, task: BoardTask, waiting: string | null): Element {
    const selected = this.selected() === task.id
    return novaHighlight(t.mode, novaCardFrame(t.mode), selected).id(`card-${task.id}`).h(cardHeight(waiting)).p(7).gap(4)
      .rounded(nova.radius.md).flex_shrink_0()
      .on_click(() => {
        this.focusHandle?.focus()
        selectBoardTask(clickedSelection(this.selected(), task.id))
      })
      .child(h_flex().gap(8).items_center().child(div().font_semibold().child(task.id))
        .child(novaBadge(t.mode, kindLabel(task.kind), "outline").h(16).px(6)))
      .child(div().h(titleClip.heightPx).line_height(`${titleClip.lineHeightPx}px`).overflow_hidden().child(task.title))
      .children(waiting === null ? [] : [div().text_color(t.muted).child(waiting)])
  }
}
