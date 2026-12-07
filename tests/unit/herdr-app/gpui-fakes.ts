import { mock } from "bun:test"
import type { OverlaySpec } from "herdr"
import type { AsyncContext, Context, FocusHandle, ScrollWheelEvent } from "gpui-kit"
import type { AgentsDocuments } from "../../../packages/herdr-app/src/agents-read"
import type { InboxDocuments } from "../../../packages/herdr-app/src/inbox-read"
import fixture from "../../fixtures/attention/herdr-app.json"

export interface Node {
  readonly calls: Array<{ readonly name: string; readonly args: ReadonlyArray<unknown> }>
  readonly kids: Array<object | string>
}

export const nodes = new WeakMap<object, Node>()

const isKid = (value: unknown): value is object | string => typeof value === "string" || (typeof value === "object" && value !== null)

export const node = (): object => elementFor({ calls: [], kids: [] })

const elementFor = (made: Node): object => {
  const element: object = new Proxy({}, {
    get: (_target, name) => (...args: ReadonlyArray<unknown>) => {
      if (name === "when") return args[0] && typeof args[1] === "function" ? args[1](element) : element
      if (name === "track_focus") return elementFor({ calls: [...made.calls, { name, args }], kids: [...made.kids] })
      const kids: ReadonlyArray<unknown> = name === "child" || name === "content" ? [args[0]] : name === "children" && Array.isArray(args[0]) ? args[0] : []
      made.kids.push(...kids.filter(isKid))
      if (name !== "child" && name !== "children") made.calls.push({ name: String(name), args })
      return element
    }
  })
  nodes.set(element, made)
  return element
}

export const shown = (element: object | string): string =>
  typeof element === "string" ? element : (nodes.get(element)?.kids ?? []).map(shown).filter((text) => text !== "").join(" ")

export const find = (element: object | string, id: string): Node | null => {
  const made = typeof element === "string" ? undefined : nodes.get(element)
  if (made === undefined) return null
  if (made.calls.some((call) => call.name === "id" && call.args[0] === id)) return made
  for (const kid of made.kids) {
    const found = find(kid, id)
    if (found !== null) return found
  }
  return null
}

const paths = (element: object | string, parents: ReadonlyArray<Node> = []): ReadonlyArray<ReadonlyArray<Node>> => {
  const made = typeof element === "string" ? undefined : nodes.get(element)
  if (made === undefined) return []
  const path = [...parents, made]
  return [path, ...made.kids.flatMap((kid) => paths(kid, path))]
}

export const parentOf = (root: object, child: Node): Node | undefined =>
  paths(root).find((path) => path.at(-1) === child)?.at(-2)

const borderWidths = {
  top: ["border", "border_y", "border_t"],
  right: ["border", "border_x", "border_r"],
  bottom: ["border", "border_y", "border_b"],
  left: ["border", "border_x", "border_l"]
}

export const visibleBorderEdges = (element: Node): ReadonlyArray<string> => {
  const color = element.calls.findLast(({ name }) => name === "border_color")?.args[0]
  if (typeof color !== "string" || /^#[0-9a-f]{6}00$/i.test(color)) return []
  return Object.entries(borderWidths).flatMap(([edge, setters]) => {
    const width = element.calls.findLast(({ name }) => setters.includes(name))?.args[0]
    const length = typeof width === "string" ? Number.parseFloat(width) : width
    return typeof length === "number" && length > 0 ? [edge] : []
  })
}

let rendering = false

export const renderFrame = <T>(draw: () => T): T => {
  const previous = rendering
  rendering = true
  try {
    return draw()
  } finally {
    rendering = previous
  }
}

const allowStateCreation = (): void => {
  if (rendering) throw new Error("Native input state cannot be created during render")
}

export const press = (view: { render(cx: Context): object }, target: string): void => {
  const rendered = paths(view.render(cx))
  const under = rendered.find((path) => path.at(-1)?.calls.some((call) => call.name === "id" && call.args[0] === target))
  if (under === undefined) throw new Error(`No element ${target}`)
  for (const path of rendered) {
    const made = path.at(-1)
    if (made !== undefined && !under.includes(made)) mouseDownOut(made)
  }
  for (const made of [...under].reverse()) mouseDown(made)
  click(find(view.render(cx), target))
}

export const showExample = (view: { render(cx: Context): object }, page: string, example: string): void => {
  press(view, `choose-${page}`)
  if (find(view.render(cx), `gallery-case-${example}`) !== null) press(view, `gallery-case-${example}`)
}

const mouseDownOut = (made: Node): void => {
  for (const call of made.calls) {
    const handler = call.args[0]
    if (call.name === "on_mouse_down_out" && typeof handler === "function") handler({}, cx)
  }
}

const mouseDown = (made: Node): void => {
  for (const call of made.calls) {
    const handler = call.args[1]
    if (call.name === "on_mouse_down" && call.args[0] === "left" && typeof handler === "function") handler({}, cx)
  }
}

export const appLayout: { current: unknown } = { current: null }
export const documents = new Map<string, unknown>()
export const sharedValues = new Map<string, unknown>()
export const sessionFiles = new Map<string, string>()
export const stalledAttention: { pending: Promise<{ code: number; stdout: string; stderr: string }> | null } = { pending: null }
export const executed: Array<string> = []
export const spawned: Array<Promise<unknown>> = []
export const ran: Array<{ readonly name: string; readonly args: unknown }> = []
export const stopped: Array<true> = []
export const clipboardWrites: Array<string> = []

let focused: FocusHandle | null = null
const focusHandle = (): FocusHandle => {
  const handle: FocusHandle = {
    focus: () => { focused = handle },
    is_focused: () => focused === handle,
    release: () => {
      if (focused !== handle) return false
      focused = null
      return true
    }
  }
  return handle
}

export const pressKey = (view: { render(cx: Context): object }, key: string): void => {
  if (focused === null) return
  const rendered = paths(view.render(cx))
  const under = rendered.find((path) => path.at(-1)?.calls.some((call) => call.name === "track_focus" && call.args[0] === focused))
  if (under === undefined) return
  for (const made of [...under].reverse()) {
    const handler = made.calls.find((call) => call.name === "on_key_down")?.args[0]
    if (typeof handler !== "function") continue
    const previous = stopped.length
    handler({ key }, cx)
    if (stopped.length !== previous) return
  }
}

const unused = (): never => { throw new Error("Unexpected App context call") }
const idleTask = () => ({ cancel: () => undefined, is_done: () => true })
class IdleEntity {
  set_props = unused
  release = unused
}
const makeContext = (every: Context["timer"]["every"]): Context => {
  const context = Object.assign(class extends IdleEntity {}, {
    stop_propagation: () => { stopped.push(true) }, notify: () => undefined, spawn: (body: (task: AsyncContext) => unknown) => {
      spawned.push(Promise.resolve(body(context)))
      return idleTask()
    },
    bind_keys: unused, propagate: unused, phase: unused, theme: unused, open_url: unused,
    read_from_clipboard: unused, write_to_clipboard: (text: string) => { clipboardWrites.push(text) },
    focus_handle: focusHandle, sleep: () => Promise.resolve(),
    timer: { after: unused, every }
  }) satisfies Context
  return context
}

export const cx = makeContext(unused)
export const cxWithoutRefresh = makeContext(idleTask)

export const click = (element: Node | null): void => {
  const handler = element?.calls.find((call) => call.name === "on_click")?.args[0]
  if (typeof handler === "function") handler({}, cx)
}

export const clickAt = (element: object, id: string): void => {
  const target = find(element, id)
  const route = paths(element).find(path => path.at(-1) === target)
  if (route === undefined) throw new Error(`No click route for ${id}`)
  for (const made of [...route].reverse()) {
    const before = stopped.length
    click(made)
    if (stopped.length !== before) return
  }
}

const listIds = new WeakMap<Node, unknown>()

const scrollAreaId = (made: Node): string | undefined => {
  if (!made.calls.some((call) => call.name === "overflow_y_scrollbar" || call.name === "overflow_y_scroll")) return undefined
  const id = made.calls.find((call) => call.name === "id")?.args[0]
  if (typeof id !== "string") throw new Error("Scroll area without an id")
  return id
}

const wheelStopped = (made: Node, event: Pick<ScrollWheelEvent, "bounds" | "delta" | "delta_lines">): boolean => {
  const before = stopped.length
  for (const call of made.calls) {
    const handler = call.args[0]
    if (call.name === "on_scroll_wheel" && typeof handler === "function") handler(event, cx)
  }
  return stopped.length !== before
}

export const verticalWheelTargets = (element: object, target: string, event: Pick<ScrollWheelEvent, "bounds" | "delta" | "delta_lines">): ReadonlyArray<string> => {
  const under = paths(element).find((path) => path.at(-1)?.calls.some((call) => call.name === "id" && call.args[0] === target))
  if (under === undefined) throw new Error(`No element ${target}`)
  const reached: Array<string> = []
  for (const made of [...under].reverse()) {
    const list = listIds.get(made)
    if (typeof list === "string") reached.push(list)
    const area = scrollAreaId(made)
    if (area !== undefined) reached.push(area)
    if (wheelStopped(made, event)) break
  }
  return reached
}

const typeInto = new WeakMap<object, (text: string) => void>()
const inputEvents = new WeakMap<object, (event: string) => void>()

export const emitInput = (input: object, event: "focus" | "blur" | "submit"): void => {
  const emit = inputEvents.get(input)
  if (emit === undefined) throw new Error("No input state")
  emit(event)
}

export const typeIn = (box: object | undefined, text: string): void => {
  const type = box === undefined ? undefined : typeInto.get(box)
  if (type === undefined) throw new Error("No answer box")
  type(text)
}

export const checkedRadio = (element: object, id: string): boolean => {
  const row = find(element, id)
  return row !== null && paths(element).some((path) => path.includes(row) && path.at(-1)?.calls.some((call) => call.name === "id" && call.args[0] === "radio-checked") === true)
}

const everyRow = (id: unknown, count: number, _key: unknown, row: (index: number, cx: Context) => object): object => {
  const element = node()
  const made = nodes.get(element)
  made?.kids.push(...Array.from({ length: count }, (_, index) => row(index, cx)))
  if (made !== undefined) listIds.set(made, id)
  return element
}

const everyRange = (id: unknown, count: number, _key: unknown, rows: (range: { start: number; end: number }, cx: Context) => ReadonlyArray<object>): object => {
  const element = node()
  const made = nodes.get(element)
  made?.kids.push(...rows({ start: 0, end: count }, cx))
  if (made !== undefined) listIds.set(made, id)
  return element
}

export const handlersInRows = (element: object): ReadonlyArray<string> =>
  paths(element).flatMap((path) => {
    const list = path.findIndex((made) => listIds.has(made))
    const made = path.at(-1)
    return list === -1 || list === path.length - 1 || made === undefined ? [] : made.calls.filter((call) => call.name.startsWith("on_")).map((call) => call.name)
  })

export const pressRow = (element: object, listId: string, key: string): void => {
  const list = paths(element).map((path) => path.at(-1)).find((made) => made !== undefined && listIds.get(made) === listId)
  const handler = list?.calls.find((call) => call.name === "on_item_click")?.args[0]
  if (typeof handler !== "function") throw new Error(`No on_item_click on ${listId}`)
  handler(key, cx)
}

const image = (path: string): object => elementFor({ calls: [{ name: "image", args: [path] }], kids: [] })
const svg = (path: string): object => elementFor({ calls: [{ name: "svg", args: [path] }], kids: [] })

void mock.module("gpui-kit", () => ({ View: Object, div: node, list: everyRow, uniform_list: everyRange, image, svg }))
void mock.module("gpui-base", () => ({
  h_flex: node, v_flex: node, h_resizable: node, resizable_panel: node,
  Textarea: { new: node }, TextareaState: { new: () => { allowStateCreation(); return { set_value: () => undefined, release: () => undefined } } }, Link: { new: node }, Scrollbar: { vertical: node }, Input: { new: () => node() },
  Button: { new: (id: string | number) => {
    const element = node()
    nodes.get(element)?.calls.push({ name: "id", args: [id] })
    return element
  } },
  Popup: { new: (id: string | number, trigger: object) => elementFor({ calls: [{ name: "id", args: [id] }, { name: "trigger", args: [trigger] }], kids: [trigger] }) },
  TextView: {
    markdown: (id: string, source: string) =>
      elementFor({ calls: [{ name: "id", args: [id] }, { name: "markdown", args: [source] }], kids: [] }),
    html: (id: string, html: string) => elementFor({ calls: [{ name: "id", args: [id] }], kids: [html] })
  },
  Avatar: { new: node }, AvatarFallback: { new: node }, AvatarImage: { new: node },
  ScrollHandle: { new: () => ({ scroll_to_item: () => undefined }) },
  InputState: { new: () => {
    allowStateCreation()
    let typed = ""
    const handlers = new Map<string, Array<(event: object, cx: Context) => void>>()
    const on = (event: string, handler: (event: object, cx: Context) => void) => {
      const list = handlers.get(event)
      if (list === undefined) handlers.set(event, [handler])
      else list.push(handler)
    }
    const emit = (event: string) => {
      for (const handler of handlers.get(event) ?? []) handler({}, cx)
    }
    const state = { value: () => typed, set_value: (text: string) => { typed = text }, on, focus: () => emit("focus"), release: () => undefined }
    inputEvents.set(state, emit)
    typeInto.set(state, (text) => {
      typed = text
      emit("change")
    })
    return state
  } }
}))

export type ExecReply = { code: number; stdout: string; stderr: string }
export const notices: Array<{ title: string; body?: string; level?: string }> = []
export const execReplies = new Map<string, Promise<ExecReply>>()

const reply = (line: string): Promise<ExecReply> => {
  const pending = execReplies.get(line)
  if (pending !== undefined) return pending
  const document = documents.get(line)
  if (document === undefined) return Promise.resolve({ code: 1, stdout: "", stderr: `Unexpected command: ${line}` })
  return Promise.resolve({ code: 0, stdout: JSON.stringify(document), stderr: "" })
}

export const appSettings: Record<string, unknown> = { theme: "Graphite" }
export const resolvedTheme: { name: string | null } = { name: null }
export const appWindow = { ready: true }
export const appPlatform: { current: "macos" | "linux" | "windows" } = { current: "macos" }

const graphite = {
  background: "#17191d", surface: "#17191d", chrome: "#101114", raised: "#2c2e31",
  working: "#e5c07b", blocked: "#f0705f", done: "#76a8ff"
}
const paper = {
  background: "#ffffff", surface: "#ffffff", chrome: "#f1f1ee", raised: "#f6f6f6",
  working: "#9a6700", blocked: "#c93c2c", done: "#2f6fe4"
}
const dawn = { ...paper, background: "#f4ecd8", surface: "#f4ecd8", chrome: "#e9dfc6", raised: "#faf4e4" }
const dusk = { ...graphite, background: "#0b1220", surface: "#0b1220", chrome: "#070b14", raised: "#1a2236" }
const installedColors: Readonly<Record<string, Record<string, string>>> = {
  Graphite: graphite, Paper: paper, "Auto (light)": dawn, "Auto (dark)": dusk
}

export const dialog = {
  overlay: null as OverlaySpec | null,
  receive: (_command: string): void => { throw new Error("No command listener") },
  confirm(mod: string): void {
    const command = this.overlay?.props?.["command"]
    if (this.overlay?.mod !== "confirm" || typeof command !== "object" || command === null || !("name" in command) ||
        typeof command.name !== "string" || !command.name.startsWith(mod + ".")) throw new Error("No confirmation for " + mod)
    this.receive(command.name.slice(mod.length + 1))
  }
}

void mock.module("herdr", () => ({
  run: (name: string, args: unknown) => ran.push({ name, args }),
  appHome: () => "/scratch/herdr-app",
  home: () => "/scratch",
  hc: () => Promise.resolve({ code: 126, stdout: "", stderr: "No core command in the fakes" }),
  props: () => undefined,
  window: () => appWindow.ready ? { platform: appPlatform.current, titlebar: "system", buttons: true, maximized: false, fullscreen: false, active: true } : null,
  readTextFile: (file: string) => Promise.resolve(sessionFiles.get(file) ?? null),
  writeTextFile: (file: string, body: string) => { sessionFiles.set(file, body); return Promise.resolve(null) },
  exec: (command: string, args: ReadonlyArray<string>) => {
    const line = [command, ...args].join(" ")
    executed.push(line)
    return line === "orc attention --json" && stalledAttention.pending !== null ? stalledAttention.pending : reply(line)
  },
  shared: (key: string) => sharedValues.get(key) ?? null, setShared: (key: string, value: unknown) => { sharedValues.set(key, value) }, layout: () => appLayout.current, theme: () => installedColors[resolvedTheme.name ?? String(appSettings["theme"])] ?? {},
  settings: () => appSettings, openOverlay: (spec: OverlaySpec) => { dialog.overlay = spec },
  closeOverlay: () => { dialog.overlay = null },
  nextCommand: () => new Promise<string>((resolve) => { dialog.receive = resolve }), notify: (notice: { title: string; body?: string; level?: string }) => { notices.push(notice) },
  themes: () => [{ name: "graphite", light: false, colors: graphite }, { name: "paper", light: true, colors: paper }]
}))

interface OpenTask {
  readonly id: string
  readonly title: string
  readonly project: string
  readonly kind: string
  readonly body: string
  readonly created: string
  readonly priority: null
  readonly parent: null
  readonly dependsOn: ReadonlyArray<string>
  readonly prState: null
  readonly status: string
  readonly hold: null
  readonly parked: null
}

export const openTask = (id: string): OpenTask => ({
  id, status: "new", prState: null, hold: null, parked: null, parent: null, priority: null,
  title: "Update the report", project: "garden", kind: "ship", body: "", created: "2026-11-24T08:00:00Z", dependsOn: []
})

export const setAttentionDocuments = (): void => {
  documents.set("orc backlog --json", { schema: "orc.backlog.v1", tasks: [...new Set([...fixture.items, ...fixture.decided].map((item) => item.task))].map(openTask) })
  documents.set("orc attention --json", fixture)
  documents.set("orc runs --json --local", { schema: "orc.runs.v1", runs: [] })
}

export const loadAttention = async (): Promise<{ readonly agents: AgentsDocuments; readonly inbox: InboxDocuments }> => {
  const { readAgents } = await import("../../../packages/herdr-app/src/agents-read")
  const { readInbox } = await import("../../../packages/herdr-app/src/inbox-read")
  setAttentionDocuments()
  const [agents, inbox] = await Promise.all([readAgents(), readInbox()])
  documents.clear()
  if (agents.kind !== "ok") throw new Error(agents.kind === "failed" ? agents.reason : agents.kind)
  if (inbox.kind !== "ok") throw new Error(inbox.kind === "failed" ? inbox.reason : inbox.kind)
  return { agents: agents.value, inbox: inbox.value }
}

export const wordsOf = (element: object | string): ReadonlyArray<string> =>
  typeof element === "string" ? [element] : (nodes.get(element)?.kids ?? []).flatMap(wordsOf)

export const wordsUnder = (element: object, id: string): ReadonlyArray<string> => find(element, id)?.kids.flatMap(wordsOf) ?? []
