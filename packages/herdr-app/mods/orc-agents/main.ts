import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { InputState, h_flex } from "gpui-base"
import { ReviewControls } from "../../src/review-controls"
import { watchFieldFocus } from "../../src/nova-orc"
import { layout, props, run, setShared, shared } from "herdr"
import { type Card, type CardStatus, type Filter, approvalOf, cardAttention, filterCards, goesOn, openedFilter, recordedStatus, unfoldedCards } from "../../src/agents"
import { type RunFacts, runFacts } from "../../src/run-agent"
import { type LocalAgents, agentsDocuments, readAgentQuestions, readLocalAgents, sameLocalAgents } from "../../src/agents-read"
import type { AttentionQueue } from "../../src/guard-attention"
import { type AgentsActions, type DetailShown, type Keyed, askMerge, detailView, submitSendBack } from "../../src/agents-view"
import { type ListReading, type Reread, runsColumn } from "../../src/runs-view"
import { type MergeAttempt, confirmationKey, mergeCommand, mergeShown, mergedNote, refuseBlocked, runMerge, watchMerges, withMerges } from "../../src/agents-merge"
import { type RunChanges, changesKey } from "../../src/changes"
import { readChanges } from "../../src/changes-read"
import { show, type Show, type ShownStep } from "../../src/guard-show"
import { ThreadTimeline } from "../../src/thread-timeline"
import { InboxAnswers, threadBoxes } from "../../src/inbox-view"
import { type Reading, readJson } from "../../src/orc-read"
import { readRunFacts } from "../../src/run-facts-read"
import { palette } from "../../src/nova-theme"
import { TurnRows } from "../../src/turns-view"
import { StepOutput } from "../../src/step-output"
import { thread } from "../../src/task-guard"
import type { Thread } from "../../src/thread"
import { type Chosen, agentStep, initialThread, targetOf } from "../../src/agents-target"
import { type RunPanel, readRunPanel, runPanelReading } from "../../src/run-panel"
import { threadShown } from "../../src/agents-thread"
import { activeChild, agentsOpenKey, openAsk, viewsStack } from "../../src/views"

type Palette = ReturnType<typeof palette>
const everyMs = 4000
const thisView = "orc-agents"
const changesBlock = "orc-changes"

const shown = (): boolean => {
  const active = activeChild(layout(), viewsStack)
  return active === null || active === thisView
}

const readingOf = <A>(keyed: Keyed<A> | null, of: string | null): Reading<A> =>
  of !== null && keyed?.of === of ? keyed.reading : { kind: "reading" }

export default class OrcAgents extends View {
  list: ListReading = { kind: "reading" }
  filter: Filter = { project: null, allRuns: false }
  find = InputState.new({ placeholder: "Find a run" })
  menuOpen = false
  selectedKey: string | null = null
  shownKey: string | null = null
  chosen: Chosen | null = null
  opened = 0
  folded = false
  foldedGroups = new Set<CardStatus>()
  steps: Keyed<Show> | null = null
  told: Keyed<Thread> | null = null
  panel: RunPanel | null = null
  readonly turnRows = new TurnRows()
  output = new StepOutput()
  openThinking = new Set<string>()
  openCalls = new Set<string>()
  readonly reviewControls = new ReviewControls()
  flippedChecks = new Set<string>()
  facts = new Map<string, RunFacts | null>()
  labelling = false
  changesProblem: string | null = null
  sharedChanges: string | null = null
  changesShown: boolean | null = null
  attempts = new Map<string, MergeAttempt>()
  busy = false
  stale = false
  questionsBusy = false
  questions: AttentionQueue = { items: [], decided: [] }
  local: LocalAgents | null = null
  listed = new Date().toISOString()
  review = InputState.new({ placeholder: "What to change before this PR merges" })
  sent: Keyed<string> | null = null
  timeline = new ThreadTimeline()
  answers = new InboxAnswers((cx) => this.refresh(cx), threadBoxes)
  private answersNeedSync = false

  override init(_props: unknown, cx: AsyncContext): void {
    const initial = initialThread(props())
    Object.assign(this, initial)
    this.timeline = new ThreadTimeline({ expandAnswers: initial.selectedKey !== null })
    watchFieldFocus(this.find)
    watchFieldFocus(this.review)
    this.review.on("submit", (_event, submitted) => this.sendBack(submitted))
    this.review.on("change", (_event, changed) => {
      this.selectedKey = this.selectedCard()?.key ?? null
      changed.notify()
    })
    this.find.on("change", (_event, changed) => this.moveSelection(changed, () => undefined, this.shownKey))
    this.refresh(cx)
    cx.spawn((task) => watchMerges(task, (spot, id) => this.startMerge(spot, id)))
    cx.timer.every(everyMs, (tick) => {
      if (shown()) this.refresh(tick)
    })
    cx.timer.every(32, (tick) => {
      if (this.turnRows.leftDrawnBand(this.output.turnsScroll) && shown()) tick.notify()
    })
    // Taking an Open run ask notifies, which the App refuses during render.
    cx.timer.every(150, (tick) => {
      this.syncAnswers(tick)
      this.openAsked(tick)
    })
  }

  refresh(cx: Context): void {
    this.refreshQuestions(cx)
    if (this.busy) {
      this.stale = true
      return
    }
    this.busy = true
    this.stale = false
    cx.spawn((task) =>
      this.readAll(task).then(() => {
        this.busy = false
        task.notify()
        this.labelRuns(task)
        if (this.stale) {
          this.refresh(task)
        }
      })
    )
  }

  refreshQuestions(cx: Context): void {
    if (this.questionsBusy) return
    this.questionsBusy = true
    cx.spawn((task) => readAgentQuestions().then((reading) => {
      this.questionsBusy = false
      if (reading.kind === "ok" && reading.value !== this.questions) {
        this.questions = reading.value
        this.showCards(this.list.kind === "ok" ? this.list.reread : null)
      }
      task.notify()
    }))
  }

  showCards(reread: Reread | null): void {
    if (this.local === null) return
    const documents = agentsDocuments(this.local, this.questions)
    this.list = { kind: "ok", cards: withMerges(documents.cards, this.attempts), reread }
    this.answersNeedSync = true
  }

  private syncAnswers(cx: AsyncContext): void {
    if (!this.answersNeedSync) return
    this.answersNeedSync = false
    // An async read can lose the view scope that native inputs need.
    this.answers.sync(cx, this.allCards().flatMap(cardAttention))
  }

  readAll(cx: Context): Promise<void> {
    return readLocalAgents().then((reading) => {
      if (reading.kind === "ok") {
        this.listed = new Date().toISOString()
        if (this.list.kind === "ok" && sameLocalAgents(this.local, reading.value)) {
          this.list = { ...this.list, reread: null }
        } else {
          this.local = reading.value
          this.showCards(null)
        }
      } else if (this.list.kind === "ok") {
        this.list = { ...this.list, reread: reading.kind === "failed" ? { reason: reading.reason, listed: this.listed } : null }
      } else {
        this.local = null
        this.list = reading
      }
      return this.readSelected(cx)
    })
  }

  readSelected(cx: Context): Promise<void> {
    cx.notify()
    if (this.selectedKey !== null && !this.visibleCards().some((card) => card.key === this.selectedKey) && this.review.value() !== "") {
      this.review.set_value("")
    }
    return Promise.all([this.readSelectedRun(), this.readSelectedThread(), this.readSelectedChanges()]).then(() => undefined)
  }

  readSelectedThread(): Promise<void> {
    const card = this.selectedCard()
    const task = card === null ? undefined : this.local?.details.find((detail) => detail.id === card.id)
    if (card === null || task === undefined) {
      this.told = null
      return Promise.resolve()
    }
    return readJson("orc", ["backlog", "thread", task.id, "--json"], thread).then((reading) => {
      if (this.selectedCard()?.id === task.id) this.told = { of: task.id, reading }
    })
  }

  readSelectedRun(): Promise<void> {
    const runId = this.selectedCard()?.runId ?? null
    if (runId === null) {
      this.steps = null
      this.panel = null
      this.output = new StepOutput()
      return Promise.resolve()
    }
    return readJson("orc", ["show", runId, "--json"], show).then(async (showReading) => {
      const card = this.selectedCard()
      if (card?.runId !== runId) return
      this.steps = { of: runId, reading: showReading }
      if (showReading.kind !== "ok") return
      const value = showReading.value
      this.facts.set(runId, runFacts(value))
      const target = this.target()
      const step = agentStep(target, value.steps)
      const output = step === null ? null : this.output.read(`${runId}/${step.id}`, runId, { ...step, status: recordedStatus(step.status, card.standing.status) }, value.taskFile)
      const panel = readRunPanel(runId, card, target, value).then((next) => {
        if (next !== null && this.selectedCard()?.runId === runId) this.panel = next
      })
      await Promise.all([output, panel])
    })
  }

  readSelectedChanges(): Promise<void> {
    const key = this.selectedCard()?.key ?? null
    const checkout = this.selectedCard()?.checkout ?? null
    const reading: Promise<Reading<RunChanges | null>> = checkout === null ? Promise.resolve({ kind: "ok", value: null }) : readChanges(checkout)
    return reading.then((changes) => {
      if ((this.selectedCard()?.key ?? null) !== key) return
      this.changesProblem = changes.kind === "failed" ? changes.reason : null
      this.shareChanges(changes.kind === "ok" ? changes.value : null)
    })
  }

  // setShared redraws every mod and layout.show moves the columns, so both go out only when the value changed.
  shareChanges(changes: RunChanges | null): void {
    const written = JSON.stringify(changes)
    if (written !== this.sharedChanges) {
      this.sharedChanges = written
      setShared(changesKey, changes)
    }
    const wanted = changes !== null
    if (wanted !== this.changesShown) {
      this.changesShown = wanted
      run(wanted ? "layout.show" : "layout.hide", { id: changesBlock })
    }
  }

  allCards(): ReadonlyArray<Card> {
    return this.list.kind === "ok" ? this.list.cards : []
  }

  labelRuns(cx: AsyncContext): void {
    const wanted = this.allCards().flatMap((card) => card.runId !== null && (!this.facts.has(card.runId) || goesOn(card.standing)) ? [card.runId] : [])
    if (this.labelling || wanted.length === 0) return
    this.labelling = true
    cx.spawn((task) => readRunFacts(wanted, this.facts, () => task.notify()).then(() => {
      this.labelling = false
    }))
  }

  startMerge(cx: AsyncContext, key: string): void {
    const approval = this.allCards().map(approvalOf).find((item) => item !== null && confirmationKey(item) === key)
    if (!approval) return
    const { task, link } = approval
    const previous = this.attempts.get(link)
    if (previous !== undefined && previous.kind !== "failed") return
    if (refuseBlocked(this.attempts, approval)) return
    this.selectedKey = this.selectedCard()?.key ?? null
    this.setAttempt(cx, link, { kind: "merging", approval })
    cx.spawn((spot) => runMerge(task).then((problem) => {
      this.setAttempt(spot, link, problem === null ? { kind: "merged" } : { kind: "failed", reason: problem })
      if (problem === null) mergedNote(task)
      this.refresh(spot)
    }))
  }

  setAttempt(cx: Context, link: string, attempt: MergeAttempt): void {
    this.attempts.set(link, attempt)
    this.showCards(this.list.kind === "ok" ? this.list.reread : null)
    cx.notify()
  }

  visibleCards(): ReadonlyArray<Card> {
    const words = this.find.value()
    return unfoldedCards(filterCards(this.allCards(), this.filter, words), this.foldedGroups)
  }

  selectedCard(): Card | null {
    const cards = this.visibleCards()
    return cards.find((card) => card.key === this.selectedKey) ?? cards.at(0) ?? null
  }

  currentSteps(card: Card): Reading<Show> | null {
    if (card.runId === null) return null
    return this.steps?.of === card.runId ? this.steps.reading : { kind: "reading" }
  }

  recordedSteps(card: Card): ReadonlyArray<ShownStep> {
    const steps = this.currentSteps(card)
    return steps?.kind === "ok" ? steps.value.steps : []
  }

  target(): Chosen | null {
    const card = this.selectedCard()
    return card === null ? null : targetOf(card, this.chosen, this.recordedSteps(card))
  }

  stepShown(): ShownStep | null {
    const card = this.selectedCard()
    return card === null ? null : agentStep(this.target(), this.recordedSteps(card))
  }

  moveSelection(cx: Context, change: () => void, before: string | null = this.selectedCard()?.key ?? null): void {
    this.menuOpen = false
    change()
    this.selectedKey = this.selectedCard()?.key ?? null
    this.shownKey = this.selectedKey
    if (before === null || this.selectedKey !== before) {
      this.chosen = null
      this.reviewControls.clear()
      this.changesProblem = null
      this.told = null
      this.shareChanges(null)
      this.review.set_value("")
    }
    this.refresh(cx)
    cx.notify()
  }

  choose(cx: Context, chosen: Chosen): void {
    const key = this.selectedCard()?.key ?? null
    this.moveSelection(cx, () => {
      this.selectedKey = key
      this.chosen = chosen
    })
  }

  flip<A>(open: Set<A>, id: A, cx: Context): void {
    if (!open.delete(id)) open.add(id)
    cx.notify()
  }

  sendBack(cx: Context): void {
    submitSendBack(this, cx)
  }

  openAsked(cx: Context): void {
    const asked = openAsk(shared(agentsOpenKey))
    if (asked === null || asked.at === this.opened || this.list.kind !== "ok") return
    this.opened = asked.at
    this.moveSelection(cx, () => {
      this.filter = openedFilter(this.allCards(), asked.run)
      this.find.set_value("")
      this.foldedGroups.clear()
      this.selectedKey = asked.run
    })
    setShared(agentsOpenKey, null)
  }

  render(): Element {
    this.turnRows.hide()
    const t = palette()
    const card = this.selectedCard()
    this.shownKey = card?.key ?? null
    const act: AgentsActions = {
      select: (spot, key) => this.moveSelection(spot, () => { this.selectedKey = key }),
      toggleFold: (spot) => { this.folded = !this.folded; this.menuOpen = false; spot.notify() },
      toggleGroup: (spot, status) => this.moveSelection(spot, () => this.flip(this.foldedGroups, status, spot)),
      setFilter: (spot, filter) => this.moveSelection(spot, () => { this.filter = filter }),
      openMenu: (spot, open) => { this.menuOpen = open; spot.notify() },
      clearFind: (spot) => this.moveSelection(spot, () => this.find.set_value("")),
      retry: (spot) => this.refresh(spot),
      choose: (spot, chosen) => this.choose(spot, chosen),
      askMerge: (_asked, approval) => { if (!refuseBlocked(this.attempts, approval)) askMerge(approval, `${thisView}.${mergeCommand}${confirmationKey(approval)}`) }
    }
    return h_flex().id("root").size_full().bg(t.background).text_size(13).text_color(t.foreground)
      .child(runsColumn(t, {
        list: this.list, filter: this.filter, find: this.find, menuOpen: this.menuOpen, selectedKey: card?.key ?? null,
        facts: this.facts, now: Date.now(), folded: this.folded, foldedGroups: this.foldedGroups
      }, act))
      .child(detailView(t, card, act, this.shownDetail(t, card, act)))
  }

  shownDetail(t: Palette, card: Card | null, act: AgentsActions): DetailShown {
    const step = card === null ? null : this.stepShown()
    const runId = card?.runId ?? null
    const of = step === null || runId === null ? null : `${runId}/${step.id}`
    const reading = card === null ? null : this.currentSteps(card)
    return {
      reading, target: this.target(), ...runPanelReading(card, reading, this.panel),
      ...mergeShown(this.attempts, card),
      step,
      thread: threadShown(t, card, act, this),
      back: { review: this.review, sent: card !== null && this.sent?.of === card.key ? this.sent.reading : null, send: (cx) => this.sendBack(cx) },
      changesProblem: this.changesProblem,
      turns: readingOf(this.output.turns, of),
      log: readingOf(this.output.log, of),
      summary: readingOf(this.output.summary, of),
      thinking: this.openThinking,
      calls: this.openCalls,
      checks: this.flippedChecks,
      turnRows: this.turnRows,
      turnsScroll: this.output.turnsScroll,
      logScroll: this.output.logScroll,
      checksScroll: this.output.checksScroll,
      reviewControls: this.reviewControls,
      flipThinking: (turn, cx) => this.flip(this.openThinking, turn, cx),
      flipCall: (call, cx) => this.flip(this.openCalls, call, cx),
      flipCheck: (check, cx) => this.flip(this.flippedChecks, check, cx)
    }
  }
}
