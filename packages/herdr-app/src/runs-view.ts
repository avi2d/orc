import { type Context, type Element, div } from "gpui-kit"
import { type InputState, h_flex, v_flex } from "gpui-base"
import { type Card, type CardStatus, type Filter, cardStatuses, filterCards, railLabel, unfoldedCards } from "./agents"
import { type RowFacts, rowFacts } from "./agent-row"
import { type AlertAction, type AlertShown, alert, field, groupRow, iconButton, listRowHeight, menuPanel, runRow, selectPopup, selectTrigger, statusDot } from "./nova-orc"
import { novaDivider, novaItemRow } from "./nova-surfaces"
import type { palette } from "./nova-theme"
import type { RunFacts } from "./run-agent"
import { projectMenu, runsHeader } from "./run-menus"
import { uniformRows } from "./rows-list"
import { shortTime } from "./task"

type Palette = ReturnType<typeof palette>

export interface RunsActions {
  readonly select: (cx: Context, key: string) => void
  readonly toggleFold: (cx: Context) => void
  readonly toggleGroup: (cx: Context, status: CardStatus) => void
  readonly setFilter: (cx: Context, filter: Filter) => void
  readonly openMenu: (cx: Context, open: boolean) => void
  readonly clearFind: (cx: Context) => void
  readonly retry: (cx: Context) => void
}

export type ListReading =
  | { readonly kind: "reading" }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "ok"; readonly cards: ReadonlyArray<Card>; readonly reread: Reread | null }

export interface Reread {
  readonly reason: string
  readonly listed: string
}

const rereadBody = (reread: Reread): string => `${reread.reason.replace(/\.$/, "")}. The list below is from ${shortTime(reread.listed)}.`

export interface RunsShown {
  readonly list: ListReading
  readonly filter: Filter
  readonly find: InputState
  readonly menuOpen: boolean
  readonly selectedKey: string | null
  readonly facts: ReadonlyMap<string, RunFacts | null>
  readonly now: number
  readonly folded: boolean
  readonly foldedGroups: ReadonlySet<CardStatus>
  readonly agentAttention?: () => ReadonlyArray<Element>
}

type ListRow =
  | { readonly kind: "group"; readonly status: CardStatus; readonly count: number }
  | { readonly kind: "card"; readonly card: Card }

type ShownRow =
  | { readonly kind: "group"; readonly status: CardStatus; readonly count: number }
  | { readonly kind: "card"; readonly card: Card; readonly facts: RowFacts }

interface Note {
  readonly key: string
  readonly shown: AlertShown
}

interface ListBody {
  readonly notes: ReadonlyArray<Note>
  readonly rows: ReadonlyArray<ListRow>
}

const listWidth = runsHeader.width
const railWidth = 112
const { controlHeight, selectorWidth, foldWidth } = runsHeader
const headerPadding = runsHeader.padding
const headerTop = runsHeader.top
const headerGap = runsHeader.gap

const findWords = (shown: RunsShown): string => shown.find.value().trim()

const groupRows = (visible: ReadonlyArray<Card>, folded: ReadonlySet<CardStatus>): ReadonlyArray<ListRow> =>
  cardStatuses.flatMap((status) => {
    const cards = visible.filter((card) => card.standing.status === status)
    if (cards.length === 0) return []
    const group: ListRow = { kind: "group", status, count: cards.length }
    return [group, ...unfoldedCards(cards, folded).map((card): ListRow => ({ kind: "card", card }))]
  })

const noMatch = (shown: RunsShown, all: ReadonlyArray<Card>, act: RunsActions): AlertShown => {
  const words = findWords(shown)
  const wider = filterCards(all, { project: null, allRuns: true }, words).length > 0 && (shown.filter.project !== null || !shown.filter.allRuns)
  const actions: ReadonlyArray<AlertAction> = [
    ...(words === "" ? [] : [{ id: "clear-find", label: "Clear the find", press: act.clearFind }]),
    ...(wider ? [{ id: "show-all-runs", label: "Show all runs", press: (cx: Context) => act.setFilter(cx, { project: null, allRuns: true }) }] : [])
  ]
  return words === ""
    ? { tone: "neutral", title: `No run in ${shown.filter.project ?? "the configured projects"}`, actions }
    : { tone: "neutral", title: `Nothing matches “${words}”`, actions }
}

const listBody = (shown: RunsShown, act: RunsActions): ListBody => {
  const list = shown.list
  if (list.kind === "reading") return { notes: [{ key: "reading", shown: { tone: "info", title: "Reading the runs", body: "orc runs --json --local" } }], rows: [] }
  if (list.kind === "failed") {
    return { notes: [{ key: "failed", shown: { tone: "error", title: "Could not read the runs", body: list.reason, actions: [{ id: "retry", label: "Retry", press: act.retry }] } }], rows: [] }
  }
  const reread: ReadonlyArray<Note> = list.reread === null ? [] : [{ key: "reread", shown: { tone: "error", title: "Could not reread the runs", body: rereadBody(list.reread), actions: [{ id: "retry", label: "Retry", press: act.retry }] } }]
  if (list.cards.length === 0) {
    return { notes: [...reread, { key: "empty", shown: { tone: "neutral", title: "No runs on this machine yet", body: "The beat starts a run from a task in the backlog. Add one with orc backlog add." } }], rows: [] }
  }
  const visible = filterCards(list.cards, shown.filter, findWords(shown))
  if (visible.length === 0) return { notes: [...reread, { key: "no-match", shown: noMatch(shown, list.cards, act) }], rows: [] }
  return { notes: reread, rows: groupRows(visible, shown.foldedGroups) }
}

const shownRow = (shown: RunsShown) => (row: ListRow): ShownRow =>
  row.kind === "group" ? row : { ...row, facts: rowFacts(row.card, row.card.runId === null ? null : shown.facts.get(row.card.runId) ?? null, shown.now) }

const rowKey = (row: ShownRow): string => row.kind === "group" ? `group-${row.status}` : `card-${row.card.key}`

const pickRow = (act: RunsActions) => (row: ShownRow, cx: Context): void => {
  if (row.kind === "group") act.toggleGroup(cx, row.status)
  else act.select(cx, row.card.key)
}

const listRow = (t: Palette, shown: RunsShown, row: ShownRow): Element =>
  row.kind === "group"
    ? groupRow(t, `group-${row.status}`, row.status, row.count, shown.foldedGroups.has(row.status))
    : runRow(t, `card-${row.card.key}`, {
      status: row.card.standing.status,
      vendor: row.facts.vendor,
      title: row.facts.title,
      detail: row.facts.waits ?? row.facts.model,
      duration: row.facts.duration
    }, row.card.key === shown.selectedKey)

const notesView = (t: Palette, notes: ReadonlyArray<Note>): ReadonlyArray<Element> =>
  notes.length === 0 ? [] : [v_flex().px(12).pt(12).gap(8).flex_none().children(notes.map((note) => alert(t, `list-${note.key}`, note.shown)))]

const attentionView = (t: Palette, shown: RunsShown): ReadonlyArray<Element> =>
  shown.agentAttention === undefined ? [] : [novaDivider(t.mode, v_flex().id("agent-attention-scroll").flex_none().max_h(320).overflow_y_scroll().px(12).py(8), "top").children(shown.agentAttention())]

const projectSelector = (t: Palette, all: ReadonlyArray<Card>, shown: RunsShown, act: RunsActions): Element => {
  const menu = projectMenu(all, shown.filter)
  const dismiss = (cx: Context): void => act.openMenu(cx, false)
  const trigger = selectTrigger(t, "filter-project", menu.chosen.name, controlHeight, selectorWidth,
    (cx) => act.openMenu(cx, !shown.menuOpen), shown.menuOpen ? dismiss : undefined)
  const panel = shown.menuOpen
    ? menuPanel(t, "filter-project", menu.choices, (choice) => choice === menu.chosen,
      (choice, cx) => act.setFilter(cx, choice.value), dismiss)
    : null
  return selectPopup("filter-project-popup", trigger, panel, "top_right")
}

const titleRow = 28

const header = (t: Palette, all: ReadonlyArray<Card>, shown: RunsShown, act: RunsActions): Element =>
  novaDivider(t.mode, h_flex().px(headerPadding).pt(headerTop).pb(8).gap(headerGap).items_center(), "bottom")
    .child(field(t, shown.find, controlHeight))
    .child(projectSelector(t, all, shown, act))
    .child(iconButton(t, "fold", "chevron-left", "Fold run list", act.toggleFold).w(foldWidth))

const rail = (t: Palette, shown: RunsShown, act: RunsActions): Element => {
  const cards = shown.list.kind === "ok" ? unfoldedCards(filterCards(shown.list.cards, shown.filter, findWords(shown)), shown.foldedGroups) : []
  return novaDivider(t.mode, v_flex().id("rail").w(railWidth).h_full().flex_shrink_0().bg(t.background), "right")
    .child(h_flex().h(titleRow + headerTop * 2).px(8).items_center().child(iconButton(t, "unfold", "right", "Unfold run list", act.toggleFold)))
    .child(uniformRows("rail-ids", cards, (card) => card.key, (card) =>
      novaItemRow(t.mode, card.key === shown.selectedKey).id(`rail-${card.key}`).h(listRowHeight).px(6).gap(6)
        .child(statusDot(t, card.standing.status).tooltip(card.standing.status))
        .child(div().min_w_0().truncate().child(railLabel(card))), { x: 6, y: 0 }, (card, cx) => act.select(cx, card.key)))
}

export const runsColumn = (t: Palette, shown: RunsShown, act: RunsActions): Element => {
  if (shown.folded) return rail(t, shown, act)
  const all = shown.list.kind === "ok" ? shown.list.cards : []
  const body = listBody(shown, act)
  return novaDivider(t.mode, v_flex().w(listWidth).h_full().flex_shrink_0().bg(t.background), "right")
    .on_key_down((event, cx) => {
      if (event.key !== "escape" || !shown.menuOpen) return
      act.openMenu(cx, false)
      cx.stop_propagation()
    })
    .child(header(t, all, shown, act))
    .children(notesView(t, body.notes))
    .child(uniformRows("cards", body.rows.map(shownRow(shown)), rowKey, (row) => listRow(t, shown, row), { x: 6, y: 6 }, pickRow(act)))
    .children(attentionView(t, shown))
}
