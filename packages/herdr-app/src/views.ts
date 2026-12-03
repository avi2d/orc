import type { AsyncContext, Context } from "gpui-kit"
import { layout, run, setShared, shared } from "herdr"

export const viewsStack = "orc-views"
const selectedTaskKey = "orc.board.selected"
const selectionRevisionKey = "orc.board.selectionRevision"
export const agentsOpenKey = "orc.agents.open"

export interface OpenAsk {
  readonly run: string
  readonly at: number
}

export const openAsk = (value: unknown): OpenAsk | null =>
  isRecord(value) && typeof value["run"] === "string" && typeof value["at"] === "number" ? { run: value["run"], at: value["at"] } : null

export const tabViews = [
  { id: "orc-chat", label: "Chat", key: "1" },
  { id: "orc-board", label: "Backlog", key: "2" },
  { id: "orc-agents", label: "Agents", key: "4" }
] as const

export const inboxView = { id: "orc-inbox", label: "Inbox", key: "5", icon: "inbox" } as const
export const iconViews = [
  { id: "orc-resources", label: "Resources", key: "3", icon: "monitor" },
  inboxView,
  { id: "orc-settings", label: "Settings", key: "6", icon: "settings" }
] as const

const inboxSelect = { command: "layout.select", args: { stack: viewsStack, child: inboxView.id } } as const

export const openInbox = (cx: Context): void => {
  cx.stop_propagation()
  run(inboxSelect.command, inboxSelect.args)
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export const taskSelection = (): { id: string | null; revision: number } => {
  const value = shared(selectedTaskKey)
  if (isRecord(value) && (typeof value["id"] === "string" || value["id"] === null) && typeof value["revision"] === "number") {
    return { id: value["id"], revision: value["revision"] }
  }
  const revision = shared(selectionRevisionKey)
  return { id: typeof value === "string" ? value : null, revision: typeof revision === "number" ? revision : 0 }
}

export const selectBoardTask = (task: string | null): void => {
  const current = taskSelection()
  if (current.id === task) return
  setShared(selectionRevisionKey, current.revision + 1)
  setShared(selectedTaskKey, task)
}

export interface Refreshed<T> {
  lastRead: number
  busy: boolean
  stale?: boolean
  reading: T
  load: () => Promise<T>
}

export interface ShownRefresh<T> extends Refreshed<T> {
  visible: boolean
}

const refreshInto = <T>(host: Refreshed<T>, spot: AsyncContext): void => {
  if (host.busy) return
  host.busy = true
  host.lastRead = Date.now()
  spot.spawn((task) => host.load().then((reading) => {
    host.reading = reading
    host.busy = false
    if (host.stale === true) {
      host.stale = false
      refreshInto(host, task)
    } else {
      task.notify()
    }
  }))
}

export const refreshInBackground = <T>(everyMs: number, cx: AsyncContext, host: Refreshed<T>): void => {
  cx.timer.every(1000, (tick) => {
    if (!host.busy && Date.now() - host.lastRead >= everyMs) {
      refreshInto(host, tick)
      tick.notify()
    }
  })
  refreshInto(host, cx)
}

export const refreshWhenShown = <T>(view: string, everyMs: number, cx: AsyncContext, host: ShownRefresh<T>): void => {
  const refresh = (spot: AsyncContext): void => refreshInto(host, spot)
  const shown = (): boolean => {
    const active = activeChild(layout(), viewsStack)
    return active === null || active === view
  }
  cx.timer.every(1000, (tick) => {
    const nowShown = shown()
    if (nowShown && (!host.visible || Date.now() - host.lastRead >= everyMs)) refresh(tick)
    host.visible = nowShown
  })
  if (shown()) {
    host.visible = true
    refresh(cx)
  }
}

export const reloadNow = <T>(cx: Context, host: ShownRefresh<T>): void => {
  if (host.busy) {
    host.stale = true
    return
  }
  host.busy = true
  cx.spawn((task) => host.load().then((reading) => {
    host.reading = reading
    host.busy = false
    if (host.stale === true) {
      host.stale = false
      reloadNow(task, host)
    }
    task.notify()
  }))
}

export const activeChild = (node: unknown, stack: string): string | null => {
  if (!isRecord(node)) {
    return null
  }
  if (node["id"] === stack) {
    return typeof node["active"] === "string" ? node["active"] : null
  }
  const children = Array.isArray(node["children"]) ? node["children"] : []
  for (const child of children) {
    const found = activeChild(child, stack)
    if (found !== null) {
      return found
    }
  }
  return null
}
