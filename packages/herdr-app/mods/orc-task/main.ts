import { type AsyncContext, type Context, type Element, View, div } from "gpui-kit"
import { InputState, h_flex, v_flex } from "gpui-base"
import { openOverlay, props, run, setShared } from "herdr"
import { type Sent, actionButton, failureLine, listenFor, sendOrc } from "../../src/ask-view"
import { placedText } from "../../src/machine-label"
import { type QueuedRun, kindLabel, queueLine } from "../../src/board"
import { messageMarkdown } from "../../src/message-view"
import { field, iconButton, tab, watchFieldFocus } from "../../src/nova-orc"
import { type Reading, readJson } from "../../src/orc-read"
import { palette } from "../../src/nova-theme"
import { type AnswerTarget, type TaskDetail, type TaskRun, answerArgv, descriptionOf, infoRows, mergeArgv, mergeablePr, runToOpen, runsOfTask } from "../../src/task"
import { taskDetails, taskRuns, taskRunsAndQueue, thread } from "../../src/task-guard"
import { type Thread, type ThreadCard, threadCards } from "../../src/thread"
import { ThreadTimeline, type ThreadActions } from "../../src/thread-timeline"
import { novaDivider } from "../../src/nova-surfaces"
import { novaSpinner } from "../../src/nova-spinner"
import { linkedText } from "../../src/links-view"
import { holdsOnTasks } from "../../src/inbox"
import { fields } from "../../src/guard"
import { agentsOpenKey, selectBoardTask, taskSelection, viewsStack, refreshWhenShown, reloadNow } from "../../src/views"

type Palette = ReturnType<typeof palette>
const tabs = ["Description", "Thread", "Info"] as const
type Tab = (typeof tabs)[number]
type TaskRead = {
  readonly selection: ReturnType<typeof taskSelection>
  readonly result: Reading<TaskDocuments>
}

interface TaskDocuments {
  readonly tasks: ReadonlyArray<TaskDetail>
  readonly runs: ReadonlyArray<TaskRun>
  readonly queued: ReadonlyArray<QueuedRun>
  readonly local: ReadonlyArray<TaskRun>
  readonly thread: Reading<Thread> | null
}

const closeTask = (t: Palette): Element => iconButton(t, "close", "x", "Close task", () => selectBoardTask(null))

const taskStatus = (t: Palette, message: string, color: Palette["muted" | "blocked"]): Element =>
  h_flex().px(16).py(12).gap(8).items_start().justify_between()
    .child(div().flex_1().min_w_0().text_color(color).child(message))
    .child(closeTask(t))

export default class OrcTask extends View {
  reading: TaskRead | null = null
  visible = false
  lastRead = 0
  busy = false
  stale = false
  selectSeq = 0
  tab: Tab = tabs[0]
  initialThreadTask: string | null = null
  shownTask: string | null = null
  shownRevision = 0
  timeline = new ThreadTimeline()
  boxes = new Map<string, InputState>()
  sent = new Map<string, Sent>()
  merging: string | null = null

  load = async (): Promise<TaskRead> => {
    const selection = taskSelection()
    const { id } = selection
    const [tasks, runs, local, told] = await Promise.all([
      readJson("orc", ["backlog", "--json"], taskDetails),
      readJson("orc", ["runs", "--json"], taskRunsAndQueue),
      readJson("orc", ["runs", "--json", "--local"], taskRuns),
      id === null ? Promise.resolve(null) : readJson("orc", ["backlog", "thread", id, "--json"], thread)
    ])
    const result: Reading<TaskDocuments> = tasks.kind !== "ok" ? tasks : runs.kind !== "ok" ? runs : local.kind !== "ok" ? local
      : { kind: "ok", value: { tasks: tasks.value, runs: runs.value.runs, queued: runs.value.queued, local: local.value, thread: told } }
    return { selection, result }
  }

  private readingFor(id: string): Reading<TaskDocuments> | null {
    const read = this.reading
    return read?.selection.id === id && read.selection.revision === this.shownRevision ? read.result : null
  }

  override init(_props: unknown, cx: AsyncContext): void {
    const parsed = fields(props(), "props")
    const initial = parsed.kind === "ok" ? parsed.value["initialThreadTask"] : null
    if (typeof initial === "string") this.initialThreadTask = initial
    refreshWhenShown("orc-board", 10_000, cx, this)
    cx.timer.every(150, (tick) => this.syncBoxes(tick))
    cx.spawn((task) => listenFor("merge", () => this.merge(task)))
  }

  reload(cx: Context): void {
    reloadNow(cx, this)
  }

  orc(cx: Context, key: string, argv: ReadonlyArray<string>, done: () => void): void {
    const issued = this.selectSeq
    sendOrc(this, cx, key, argv, done, () => issued === this.selectSeq)
  }

  answer(cx: Context, task: string, key: string, reply: AnswerTarget, words: string, done: () => void): void {
    if (this.sent.get(key)?.kind === "sending") return
    const argv = answerArgv(task, reply, words)
    if (argv === null) return
    this.orc(cx, key, argv, done)
  }

  answerFromBox(cx: Context, task: string, card: ThreadCard, reply: AnswerTarget): void {
    const box = this.boxes.get(card.key)
    if (box !== undefined) this.answer(cx, task, card.key, reply, box.value(), () => box.set_value(""))
  }

  cards(task: TaskDetail): ReadonlyArray<ThreadCard> | null {
    const reading = this.readingFor(task.id)
    if (reading?.kind !== "ok") return null
    const told = reading.value.thread
    return told?.kind === "ok" && told.value.task === task.id ? threadCards(told.value, task, holdsOnTasks(reading.value.tasks).get(task.id)) : null
  }

  askMerge(task: string): void {
    this.merging = task
    openOverlay({
      mod: "confirm",
      kind: "dialog",
      width: 420,
      height: 180,
      props: { title: `Merge the pull request for ${task}?`, detail: "This squashes the pull request into its base branch.", command: { name: "orc-task.merge" } }
    })
  }

  merge(cx: Context): void {
    const task = this.merging
    this.merging = null
    if (task === null || task !== taskSelection().id) return
    this.orc(cx, "merge", mergeArgv(task), () => undefined)
  }

  // InputState.new refuses to run during render, so boxes are made here on a timer tick.
  syncBoxes(cx: AsyncContext): void {
    const { id, revision } = taskSelection()
    let changed = false
    if (id !== this.shownTask || revision !== this.shownRevision) {
      this.selectSeq += 1
      this.shownTask = id
      this.shownRevision = revision
      this.tab = id !== null && id === this.initialThreadTask ? "Thread" : tabs[0]
      for (const box of this.boxes.values()) box.release()
      this.timeline = new ThreadTimeline()
      this.boxes.clear()
      this.sent.clear()
      if (id !== null) reloadNow(cx, this)
      changed = true
    }
    const reading = id === null ? null : this.readingFor(id)
    const task = reading?.kind === "ok" ? reading.value.tasks.find((entry) => entry.id === id) : undefined
    if (task !== undefined && this.makeBoxes(task)) changed = true
    if (changed) cx.notify()
  }

  makeBoxes(task: TaskDetail): boolean {
    let made = false
    for (const card of this.cards(task) ?? []) {
      const reply = card.reply
      if (reply === null || this.boxes.has(card.key)) continue
      const box = watchFieldFocus(InputState.new({ placeholder: reply.kind === "question" ? `Answer ${reply.id}` : "Answer the hold" }))
      box.on("change", (_event, changeCx) => changeCx.notify())
      box.on("submit", (_event, submitCx) => this.answerFromBox(submitCx, task.id, card, reply))
      this.boxes.set(card.key, box)
      made = true
    }
    return made
  }

  render(): Element {
    const t = palette()
    const { id, revision } = taskSelection()
    const root = novaDivider(t.mode, v_flex().id("root").size_full().min_w_0().bg(t.background).text_size(13).text_color(t.foreground), "left")
    if (id === null) return root.child(div().p(16).text_color(t.muted).child("Select a card to see its task"))
    const reading = id === this.shownTask && revision === this.shownRevision ? this.readingFor(id) : null
    if (reading === null || reading.kind === "reading") return root.child(taskStatus(t, "Reading the task", t.muted))
    if (reading.kind === "failed") return root.child(taskStatus(t, reading.reason, t.blocked))
    const task = reading.value.tasks.find((entry) => entry.id === id)
    if (task === undefined) return root.child(taskStatus(t, `${id} was not in the latest backlog read`, t.muted))
    const runs = runsOfTask(reading.value.runs, task.id)
    const local = new Set(reading.value.local.map((localRun) => localRun.id))
    return root.child(this.header(t, task, runToOpen(runs, local), queueLine(reading.value.queued, task.id)))
      .child(this.tabStrip(t))
      .child(this.tabBody(t, task, runs))
  }

  header(t: Palette, task: TaskDetail, open: string | null, waiting: ReturnType<typeof queueLine>): Element {
    const facts = v_flex().flex_1().min_w_0().gap(4)
      .child(h_flex().gap(8).child(div().font_semibold().child(task.id)).child(div().text_color(t.dim).child(kindLabel(task.kind))))
      .child(div().font_semibold().child(messageMarkdown(t, `task-title-${task.id}`, task.title)))
    const actions = open !== null ? [actionButton(t, "open-run", "Open run", false, () => {
      setShared(agentsOpenKey, { run: open, at: Date.now() })
      run("layout.select", { stack: viewsStack, child: "orc-agents" })
    })] : waiting !== null ? [div().flex_shrink_0().py(4).text_color(t.muted).child(placedText(waiting, t.muted))] : []
    return novaDivider(t.mode, h_flex().px(16).py(12).gap(12).items_start(), "bottom").child(facts).children(actions).child(closeTask(t))
  }

  tabStrip(t: Palette): Element {
    return novaDivider(t.mode, h_flex().px(12).h(36).gap(4).items_center(), "bottom")
      .children(tabs.map((label) => tab(t, `tab-${label}`, label, label === this.tab, (cx) => { this.tab = label; cx.notify() })))
  }

  tabBody(t: Palette, task: TaskDetail, runs: ReadonlyArray<TaskRun>): Element {
    const body = v_flex().id(`body-${this.tab}`).flex_1().min_h_0().overflow_y_scrollbar().p(16).gap(12)
    switch (this.tab) {
      case "Thread": {
        const reading = this.readingFor(task.id)
        const told = reading?.kind === "ok" ? reading.value.thread : null
        if (told?.kind === "failed") return body.child(div().text_color(t.blocked).child(told.reason))
        const cards = this.cards(task)
        if (cards === null || told?.kind !== "ok") return body.child(h_flex().gap(8).child(novaSpinner(t.foreground, 16)).child("Reading the thread"))
        return cards.length === 0
          ? body.child(div().text_color(t.muted).child(`Nothing is said on ${task.id} yet`))
          : body.child(v_flex().w_full().max_w(720).self_center().gap(16).children(this.timeline.rows(t, task.id, cards, this.controls(task.id))))
      }
      case "Description": {
        const description = descriptionOf(task.body)
        return description === ""
          ? body.child(div().text_color(t.muted).child("No description"))
          : body.child(messageMarkdown(t, `description-${task.id}`, description))
      }
      case "Info":
        return body.gap(6).children(infoRows(task, runs).map((row) => {
          const line = h_flex().gap(12).items_start()
            .child(div().w(96).flex_shrink_0().text_color(t.dim).child(row.label))
            .child(div().flex_1().min_w_0().child(typeof row.value !== "string" ? placedText(row.value, t.muted) : row.label === "Waits for reviewer"
              ? messageMarkdown(t, "reviewer-wait", row.value)
              : linkedText(`info-${row.label}`, row.value)))
          return row.label === "PR" && mergeablePr(task) !== null ? line.child(this.mergeButton(t, task.id)) : line
        })).children(failureLine(t, this.sent.get("merge")))
    }
  }

  mergeButton(t: Palette, task: string): Element {
    return actionButton(t, "merge", "Merge", this.sent.get("merge")?.kind === "sending", () => this.askMerge(task))
  }

  controls(task: string): ThreadActions {
    return {
      draft: card => this.boxes.get(card.key)?.value(),
      choose: (card, words, cx) => { this.boxes.get(card.key)?.set_value(words); cx.notify() },
      submit: (card, cx) => { if (card.reply !== null) this.answerFromBox(cx, task, card, card.reply) },
      sent: card => this.sent.get(card.key),
      reply: (card) => this.replyBox(palette(), task, card),
      failure: (card) => failureLine(palette(), this.sent.get(card.key))
    }
  }

  replyBox(t: Palette, task: string, card: ThreadCard): ReadonlyArray<Element> {
    const reply = card.reply
    const box = this.boxes.get(card.key)
    if (reply === null || box === undefined) return []
    const sending = this.sent.get(card.key)?.kind === "sending"
    return [h_flex().gap(8).items_center()
      .child(field(t, box, 32, "thread"))
      .child(actionButton(t, `send-${card.key}`, sending ? "Sending" : "Send", sending, (cx) => this.answerFromBox(cx, task, card, reply)))]
  }
}
