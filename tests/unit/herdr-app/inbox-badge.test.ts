import { expect, spyOn, test } from "bun:test"
import fixture from "../../fixtures/attention/herdr-app.json"
import { type AsyncContext } from "gpui-kit"
import { appLayout, cx, documents, find, setAttentionDocuments, spawned, wordsUnder } from "./gpui-fakes"

test("the Inbox badge refreshes on the Board without counting events, PRs, or agent decisions", async () => {
  const { default: OrcTabs } = await import("../../../packages/herdr-app/mods/orc-tabs/main")
  const view = new OrcTabs()
  const previous = appLayout.current
  const clock = spyOn(Date, "now").mockReturnValue(50_000)
  const ticks: Array<(cx: AsyncContext) => void> = []
  const context = Object.assign(class extends cx {}, {
    timer: { ...cx.timer, every: (_ms: number, tick: (cx: AsyncContext) => void) => {
      ticks.push(tick)
      return { cancel: () => undefined, is_done: () => false }
    } }
  })
  const badge = (): ReadonlyArray<string> => wordsUnder(view.render(cx), "inbox-question-badge")
  setAttentionDocuments()
  const start = spawned.length
  try {
    appLayout.current = { id: "orc-views", active: "orc-board" }
    view.init(null, context)
    expect(badge()).toEqual([])
    await spawned[start]
    expect(badge()).toEqual(["2"])

    expect(ticks).toHaveLength(1)
    const refresh = async (items: ReadonlyArray<typeof fixture.items[number]>) => {
      const firstRead = spawned.length
      documents.set("orc attention --json", { ...fixture, items })
      clock.mockReturnValue(Date.now() + 60_000)
      for (const tick of ticks) tick(cx)
      await Promise.all(spawned.slice(firstRead))
    }

    await refresh(fixture.items.filter(item => item.id !== "garden-7.question-3.2026-11-25T07_00_00_000Z"))
    expect(badge()).toEqual(["1"])
    await refresh(fixture.items.filter(item => item.task !== "garden-7" && item.task !== "garden-8"))
    expect(badge()).toEqual([])
  } finally {
    spawned.length = start
    clock.mockRestore()
    appLayout.current = previous
    documents.clear()
  }
})

const twelveQuestions = Array.from({ length: 12 }, (_, index) => ({
  id: `garden-8.ask-${index + 1}.2026-11-25T07_48_00_000Z`,
  kind: "worker-question", task: "garden-8", text: "How wide should the herb bed be?",
  asked: "2026-11-25T07:48:00.000Z", owner: "user", ageSeconds: 720, overdue: true
}))

const badgeWithTicks = async () => {
  const { default: OrcTabs } = await import("../../../packages/herdr-app/mods/orc-tabs/main")
  const view = new OrcTabs()
  const ticks: Array<(cx: AsyncContext) => void> = []
  const context = Object.assign(class extends cx {}, {
    timer: { ...cx.timer, every: (_ms: number, tick: (cx: AsyncContext) => void) => {
      ticks.push(tick)
      return { cancel: () => undefined, is_done: () => false }
    } }
  })
  const tickAll = async (): Promise<void> => {
    const first = spawned.length
    for (const tick of ticks) tick(cx)
    await Promise.all(spawned.slice(first))
  }
  return { view, context, tickAll, badge: (): ReadonlyArray<string> => wordsUnder(view.render(cx), "inbox-question-badge") }
}

test("a failed Inbox badge count is read again within the 6 s visual settle window instead of waiting the 10 s refresh", async () => {
  const { view, context, tickAll, badge } = await badgeWithTicks()
  const clock = spyOn(Date, "now").mockReturnValue(50_000)
  setAttentionDocuments()
  documents.delete("orc attention --json")
  const start = spawned.length
  try {
    view.init(null, context)
    await spawned[start]
    expect(badge()).toEqual([])
    documents.set("orc attention --json", { ...fixture, items: twelveQuestions })
    clock.mockReturnValue(53_000)
    await tickAll()
    expect(badge()).toEqual(["9+"])
  } finally {
    spawned.length = start
    clock.mockRestore()
    documents.clear()
  }
})

test("a permanently failing Inbox badge count falls back to the 10 s refresh after five 2 s retries instead of running orc every 2 s forever", async () => {
  const { view, context, tickAll } = await badgeWithTicks()
  const clock = spyOn(Date, "now").mockReturnValue(50_000)
  setAttentionDocuments()
  documents.delete("orc attention --json")
  const start = spawned.length
  const reads = (): number => executed.filter((line) => line === "orc attention --json").length
  const readAt: Array<number> = []
  try {
    executed.length = 0
    view.init(null, context)
    await spawned[start]
    if (reads() === 1) readAt.push(0)
    for (let second = 1; second <= 30; second += 1) {
      const before = reads()
      clock.mockReturnValue(50_000 + second * 1_000)
      await tickAll()
      if (reads() > before) readAt.push(second)
    }
    expect(readAt).toEqual([0, 2, 4, 6, 8, 10, 20, 30])
  } finally {
    spawned.length = start
    clock.mockRestore()
    documents.clear()
  }
})

test("the Inbox badge shows 9+ instead of growing with the full count", async () => {
  const { default: OrcTabs } = await import("../../../packages/herdr-app/mods/orc-tabs/main")
  const view = new OrcTabs()
  const context = Object.assign(class extends cx {}, {
    timer: { ...cx.timer, every: () => ({ cancel: () => undefined, is_done: () => false }) }
  })
  setAttentionDocuments()
  documents.set("orc attention --json", { ...fixture, items: twelveQuestions })
  const start = spawned.length
  try {
    view.init(null, context)
    await spawned[start]
    const page = view.render(cx)
    expect(wordsUnder(page, "inbox-question-badge")).toEqual(["9+"])
    expect(find(page, "tab-orc-inbox")?.calls.findLast(call => call.name === "accessibility_label")?.args[0])
      .toBe("Inbox, 12 open questions")
  } finally {
    spawned.length = start
    documents.clear()
  }
})
