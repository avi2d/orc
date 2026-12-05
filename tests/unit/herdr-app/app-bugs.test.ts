import { expect, test } from "bun:test"
import type { AsyncContext, Context, FocusHandle, View } from "gpui-kit"
import { appKeys } from "../../../packages/herdr-app/src/workspace-shortcuts"
import type { Thread } from "../../../packages/herdr-app/src/thread"
import { appLayout, appWindow, click, clickAt, cx, cxWithoutRefresh, dialog, find, loadAttention, nodes, openTask, ran, renderFrame, sharedValues, spawned } from "./gpui-fakes"

const thread = {
  task: "garden-6",
  entries: [
    { who: "worker", kind: "question", at: null, id: "garden-6.retry.1", text: "Run it again?" },
    { who: "beat", kind: "withdrawn", at: null, id: "garden-6.retry.1", text: "task closed" },
    { who: "worker", kind: "note", at: null, id: null, text: "The run stopped." }
  ]
} satisfies Thread

const threadRows = async () => {
  const { threadCards } = await import("../../../packages/herdr-app/src/thread")
  const { ThreadTimeline } = await import("../../../packages/herdr-app/src/thread-timeline")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  const task = { ...openTask(thread.task), kind: "ship", state: { status: "new" } } as const
  return new ThreadTimeline().rows(palette(), task.id, threadCards(thread, task))
}

test("Thread questions and run failure evidence use native selection instead of inert text", async () => {
  const { InboxAnswers } = await import("../../../packages/herdr-app/src/inbox-view")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  const { inbox } = await loadAttention()
  const event = inbox.items.find(item => item.kind === "event")
  if (event === undefined) throw new Error("Missing Event fixture")
  const answers = new InboxAnswers(() => undefined)
  const id = `run-died-${event.key}`
  const render = () => answers.item(palette(), event, () => undefined)
  click(find(render(), `${id}-details`))
  const [question] = await threadRows()
  const prose = [
    find(question, "garden-6-question-garden-6.retry.1-title"),
    find(answers.askCard(palette(), event, () => undefined), `${id}-cause`),
    find(render(), `${id}-cause`),
    find(render(), `${id}-evidence-source`)
  ]
  expect(prose.map(view => view?.calls.find(call => call.name === "selectable")?.args)).toEqual([[true], [true], [true], [true]])
})

test("a worker question outcome click does not bubble into picking the option and focusing the answer box", async () => {
  const { InboxAnswers, threadBoxes } = await import("../../../packages/herdr-app/src/inbox-view")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  const { inbox } = await loadAttention()
  const item = inbox.items.find(entry => entry.task === "garden-8")
  const option = item?.ask.options[0]
  if (item === undefined || option === undefined) throw new Error("Missing worker question option")
  const answers = new InboxAnswers(() => undefined, threadBoxes)
  answers.sync(cx, [item])
  const row = answers.optionRow(palette(), item, option, 0, () => undefined)
  const id = `option-${item.key}-${option.letter}`
  const box = answers.boxes.get(item.key)
  if (box === undefined) throw new Error("Missing worker question answer box")
  let focused = false
  box.on("focus", () => { focused = true })

  clickAt(row, `${id}-outcome`)
  expect(box.value()).toBe("")
  expect(answers.isPicked(item, option)).toBe(false)
  expect(focused).toBe(false)
  clickAt(row, id)
  expect(box.value()).toBe(option.text)
  expect(answers.isPicked(item, option)).toBe(true)
  expect(focused).toBe(true)
})

const textSize = (element: object | string, words: string, inherited?: number): number | undefined => {
  if (typeof element === "string") return element === words || element === `<p>${words}</p>\n` ? inherited : undefined
  const view = nodes.get(element)
  const local: unknown = view?.calls.findLast(call => call.name === "text_size")?.args[0]
  const size = typeof local === "number" ? local : inherited
  return view?.kids.map(child => textSize(child, words, size)).find(found => found !== undefined)
}

test("the task closed row does not use a smaller font than the question and note beside it", async () => {
  const [question, closed, note] = await threadRows()
  expect(textSize(closed, "task closed")).toBe(13)
  expect(textSize(question, "Run it again?")).toBe(textSize(closed, "task closed"))
  expect(textSize(note, "The run stopped.")).toBe(textSize(closed, "task closed"))
})

const initView = (view: Pick<View, "init">, context: AsyncContext): void => view.init?.(undefined, context)

test("Cmd+3 takes keyboard focus off the mouse-clicked Resources button instead of only selecting Agents", async () => {
  const { default: OrcTabs } = await import("../../../packages/herdr-app/mods/orc-tabs/main")
  const made: FocusHandle[] = []
  const deferred: Array<(task: AsyncContext) => unknown> = []
  const tabCx: Context = Object.assign(class extends cx {}, {
    focus_handle: () => {
      const handle = cx.focus_handle()
      made.push(handle)
      return handle
    },
    timer: {
      every: () => ({ cancel: () => undefined, is_done: () => false }),
      after: (_ms: number, task: (task: AsyncContext) => unknown) => {
        deferred.push(task)
        return { cancel: () => undefined, is_done: () => false }
      }
    }
  })
  const layoutAt = (child: string) => ({ id: "orc-views", active: child })
  const pointer = cx.focus_handle()
  const view = new OrcTabs()
  const render = () => renderFrame(() => view.render(tabCx))
  const start = spawned.length
  const receive = dialog.receive
  try {
    appLayout.current = layoutAt("orc-board")
    initView(view, tabCx)
    const resources = find(render(), "tab-orc-resources")
    const clicked = resources?.calls.find(call => call.name === "track_focus")?.args[0]
    const resourcesFocus = made.find(handle => handle === clicked) ?? pointer
    resourcesFocus.focus()
    click(resources)
    expect(ran.at(-1)).toEqual({ name: "layout.select", args: { stack: "orc-views", child: "orc-resources" } })
    appLayout.current = layoutAt("orc-resources")
    render()
    expect(resourcesFocus.is_focused()).toBe(true)

    const binding = appKeys["layout:orc"]["cmd-3"]
    if (typeof binding !== "object") throw new Error("Cmd+3 must select a layout view")
    appLayout.current = layoutAt(binding.args.child)
    const agents = find(render(), "tab-orc-agents")
    expect(resourcesFocus.is_focused()).toBe(true)
    for (const task of deferred.splice(0)) task(tabCx)
    const active = agents?.calls.find(call => call.name === "track_focus")?.args[0]
    expect(resourcesFocus.is_focused()).toBe(false)
    expect(made.find(handle => handle === active)?.is_focused()).toBe(true)
  } finally {
    for (const handle of [pointer, ...made]) handle.release()
    dialog.receive = receive
    spawned.length = start
    appLayout.current = null
  }
})

const attachedRaw = { id: "orc-chat-raw", type: "column", children: [{ id: "orc-chat-pane", type: "block", content: { terminal: "orc-chat-pane" } }] }

test("activating Chat by click or shortcut focuses the terminal rather than leaving focus on Turns", async () => {
  const { default: OrcTabs } = await import("../../../packages/herdr-app/mods/orc-tabs/main")
  const context: Context = Object.assign(class extends cx {}, {
    timer: { ...cx.timer, every: () => ({ cancel: () => undefined, is_done: () => false }) }
  })
  const previous = appLayout.current
  const receive = dialog.receive
  const start = spawned.length
  const view = new OrcTabs()
  try {
    appLayout.current = { id: "orc-views", active: "orc-board", children: [{ id: "orc-chat", active: "orc-chat-turns", children: [attachedRaw] }] }
    sharedValues.set("orc.chat.session", "/scratch/chat.jsonl")
    initView(view, context)
    const expected = [
      { name: "layout.select", args: { stack: "orc-views", child: "orc-chat" } },
      { name: "layout.select", args: { stack: "orc-chat", child: "orc-chat-raw" } },
      { name: "pane.focus", args: { terminal: "orc-chat-pane" } }
    ]
    const clickStart = ran.length
    click(find(view.render(cx), "tab-orc-chat"))
    expect(ran.slice(clickStart)).toEqual(expected)
    const keyStart = ran.length
    const binding = appKeys["layout:orc"]["ctrl-1"]
    if (typeof binding !== "string") throw new Error("Ctrl+1 must invoke the Orc Tabs mod")
    dialog.receive(binding.slice("orc-tabs.".length))
    await Promise.resolve()
    expect(ran.slice(keyStart)).toEqual(expected)
  } finally {
    sharedValues.delete("orc.chat.session")
    appLayout.current = previous
    dialog.receive = receive
    spawned.length = start
  }
})

for (const chord of ["cmd-1", "cmd-shift-h"] as const) {
  test(chord + (chord === "cmd-1" ? " does not leave Backlog selected" : " does not leave Keyboard shortcuts closed") + " after reopening Orc", async () => {
    const { default: OrcTabs } = await import("../../../packages/herdr-app/mods/orc-tabs/main")
    const { overlay, receive } = dialog
    const before = spawned.length
    const from = ran.length
    const previous = appLayout.current
    try {
      dialog.overlay = null
      appLayout.current = { id: "orc-views", active: "orc-board" }
      appWindow.ready = false
      initView(new OrcTabs(), cxWithoutRefresh)
      appWindow.ready = true
      const binding = appKeys["layout:orc"][chord]
      if (typeof binding !== "string") throw new Error("Expected an Orc command")
      dialog.receive(binding.slice("orc-tabs.".length))
      await Promise.resolve()
      if (chord === "cmd-1") expect(ran.slice(from)).toContainEqual({ name: "layout.select", args: { stack: "orc-views", child: "orc-chat" } })
      else expect(dialog.overlay).toMatchObject({ mod: "orc-keybindings", kind: "dialog" })
    } finally {
      appWindow.ready = true
      appLayout.current = previous
      Object.assign(dialog, { overlay, receive })
      spawned.length = before
    }
  })
}

test("a chat that finishes starting after the user leaves does not steal focus from Backlog", async () => {
  const { focusChatIfRaw } = await import("../../../packages/herdr-app/src/chat-focus")
  const previous = appLayout.current
  const children = [{ id: "orc-chat", active: "orc-chat-raw", children: [attachedRaw] }]
  const before = ran.length
  try {
    appLayout.current = { id: "orc-views", active: "orc-board", children }
    focusChatIfRaw()
    expect(ran.slice(before)).toEqual([])
    appLayout.current = { id: "orc-views", active: "orc-chat", children }
    focusChatIfRaw()
    expect(ran.slice(before)).toEqual([{ name: "pane.focus", args: { terminal: "orc-chat-pane" } }])
  } finally {
    appLayout.current = previous
  }
})
