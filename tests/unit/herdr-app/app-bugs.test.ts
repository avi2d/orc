import { expect, test } from "bun:test"
import type { AsyncContext, Context, FocusHandle, View } from "gpui-kit"
import keys from "../../../packages/herdr-app/keys.json"
import type { Thread } from "../../../packages/herdr-app/src/thread"
import { appLayout, click, clickAt, cx, find, loadAttention, nodes, openTask, ran, renderFrame } from "./gpui-fakes"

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

test("Thread questions, Event prose, and Inbox Details use native selection instead of inert text", async () => {
  const { InboxAnswers } = await import("../../../packages/herdr-app/src/inbox-view")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  const { inbox } = await loadAttention()
  const event = inbox.items.find(item => item.kind === "event")
  if (event === undefined) throw new Error("Missing Event fixture")
  const answers = new InboxAnswers(() => undefined)
  const eventCard = answers.askCard(palette(), event, () => undefined)
  const inboxCard = answers.item(palette(), event, () => undefined)
  const [question] = await threadRows()
  const prose = [
    find(question, "garden-6-question-garden-6.retry.1-title"),
    find(eventCard, `ask-question-${event.key}`),
    find(eventCard, `ask-context-${event.key}`),
    find(inboxCard, `context-${event.key}-text-0`)
  ]
  expect(prose.map(view => view?.calls.find(call => call.name === "selectable")?.args)).toEqual([[true], [true], [true], [true]])
})

test("an Event outcome click does not bubble into picking the option and focusing the answer box", async () => {
  const { InboxAnswers, threadBoxes } = await import("../../../packages/herdr-app/src/inbox-view")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  const { inbox } = await loadAttention()
  const event = inbox.items.find(item => item.kind === "event")
  const option = event?.ask.options[0]
  if (event === undefined || option === undefined) throw new Error("Missing Event option fixture")
  const answers = new InboxAnswers(() => undefined, threadBoxes)
  answers.sync(cx, [event])
  const row = answers.optionRow(palette(), event, option, 0, () => undefined)
  const id = `option-${event.key}-${option.letter}`
  const box = answers.boxes.get(event.key)
  if (box === undefined) throw new Error("Missing Event answer box")
  let focused = false
  box.on("focus", () => { focused = true })

  clickAt(row, `${id}-outcome`)
  expect(box.value()).toBe("")
  expect(answers.isPicked(event, option)).toBe(false)
  expect(focused).toBe(false)
  clickAt(row, id)
  expect(box.value()).toBe(option.text)
  expect(answers.isPicked(event, option)).toBe(true)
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

    appLayout.current = layoutAt(keys["layout:orc"]["cmd-3"].args.child)
    const agents = find(render(), "tab-orc-agents")
    expect(resourcesFocus.is_focused()).toBe(true)
    for (const task of deferred.splice(0)) task(tabCx)
    const active = agents?.calls.find(call => call.name === "track_focus")?.args[0]
    expect(resourcesFocus.is_focused()).toBe(false)
    expect(made.find(handle => handle === active)?.is_focused()).toBe(true)
  } finally {
    for (const handle of [pointer, ...made]) handle.release()
    appLayout.current = null
  }
})
