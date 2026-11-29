import { expect, test } from "bun:test"
import type { Card } from "../../../packages/herdr-app/src/agents"
import type { InboxAnswer } from "../../../packages/herdr-app/src/inbox"
import { resolvePalette } from "../../../packages/herdr-app/src/palette-values"
import type { TaskDetail } from "../../../packages/herdr-app/src/task"
import type { Thread } from "../../../packages/herdr-app/src/thread"
import fixture from "../../fixtures/herdr-thread/changelog.json"
import { click, cx, documents, execReplies, executed, find, nodes, spawned, typeIn } from "./gpui-fakes"

const task: TaskDetail = {
  id: fixture.task, title: "Review the release entry", body: "", kind: "ship", created: "2026-11-20T14:00:00Z",
  priority: null, parent: null, dependsOn: [], prState: null, hold: null, parked: null, state: { status: "new" }
}

const questionId = "garden-1.changelog-not-updated.2026-11-20T14_58_00_000Z"
const askKey = `${task.id}/${questionId}`
const live = {
  key: askKey, task: task.id, title: task.title, who: "worker", kind: "decision", asked: "2026-11-20T14:58:00.000Z",
  recommendation: null, ask: { question: "Change the release entry?", context: null, options: [{ letter: "A", text: "Accept", picture: null }] },
  action: { kind: "answer", target: { kind: "question", id: "changelog-not-updated" } }
} satisfies InboxAnswer

const card: Card = {
  key: task.id, id: task.id, title: task.title, project: "garden", known: true, kind: "ship", delivery: null,
  standing: { status: "Awaiting you", waiting: { on: "answer", items: [live] } },
  where: "Waiting for an answer", runId: null, checkout: null, sendBack: null, openPr: null
}

const wordsOf = (element: object | string): ReadonlyArray<string> =>
  typeof element === "string" ? [element] : nodes.get(element)?.kids.flatMap(wordsOf) ?? []

const fixtureThread = async (): Promise<Thread> => {
  const { guardJson } = await import("../../../packages/herdr-app/src/guard")
  const { thread } = await import("../../../packages/herdr-app/src/task-guard")
  const parsed = guardJson(JSON.stringify(fixture), thread)
  if (parsed.kind !== "ok") throw new Error(parsed.reason)
  return parsed.value
}

test("overlays the live ask at its recorded question, not after the escalation or with a second send target", async () => {
  const { div } = await import("gpui-kit")
  const { InboxAnswers, threadBoxes } = await import("../../../packages/herdr-app/src/inbox-view")
  const { threadShown } = await import("../../../packages/herdr-app/src/agents-thread")
  const { ThreadNavigation } = await import("../../../packages/herdr-app/src/thread-view")
  const told = await fixtureThread()
  const answers = new InboxAnswers(() => undefined, threadBoxes)
  const threadNavigation = new ThreadNavigation()
  const details = [task]
  const render = (entries: Thread["entries"]) => div().children(threadShown(resolvePalette({}), card, {
    askMerge: () => undefined, retry: () => undefined
  }, { answers, local: { details }, told: { of: task.id, reading: { kind: "ok", value: { ...told, entries } } }, threadNavigation }))
  const active = told.entries.filter((entry) => entry.kind !== "answer")
  answers.sync(cx, [live])

  const first = render(active)
  expect(wordsOf(first).filter((text) => text.includes("CHANGELOG.md") || text.includes("Release needs"))).toEqual([
    "Change `CHANGELOG.md`?\n- Accept\n- Edit by hand", "escalated: Release needs the captain."
  ])
  expect(wordsOf(first).filter((word) => word === "Send")).toEqual(["Send"])
  expect(find(first, `ask-${askKey}`)).toBeNull()
  click(find(first, `option-${askKey}-A`))
  expect(answers.boxes.get(askKey)?.value()).toBe("Accept")

  const command = "orc backlog answer garden-1 changelog-not-updated=Accept with edits."
  typeIn(answers.boxes.get(askKey), "Accept with edits.")
  execReplies.set(command, Promise.resolve({ code: 1, stdout: "", stderr: "The run is unreachable" }))
  executed.length = 0
  spawned.length = 0
  try {
    click(find(first, `send-${askKey}`))
    await Promise.all(spawned)
    const failed = render(active)
    expect(wordsOf(failed)).toContain("Retry")
    expect(answers.boxes.get(askKey)?.value()).toBe("Accept with edits.")
    execReplies.delete(command)
    documents.set(command, "recorded")
    click(find(failed, `send-${askKey}`))
    await Promise.all(spawned)
    expect(executed).toEqual([command, command])
    expect(wordsOf(render(active))).toContain("Answer recorded")
  } finally {
    execReplies.delete(command)
    documents.delete(command)
  }

  const delivered = { kind: "delivered", who: "beat", at: null, id: questionId, text: "handed to the run that asked" } as const
  const settled = render([...told.entries, delivered])
  expect(wordsOf(settled)).toContain(delivered.text)
  expect(find(settled, `send-${askKey}`)).toBeNull()

  const withdrawn = { ...delivered, kind: "withdrawn", text: "The question no longer needs an answer." } as const
  const noLongerOpen = render([...active, withdrawn])
  expect(wordsOf(noLongerOpen)).toContain(withdrawn.text)
  expect(find(noLongerOpen, `send-${askKey}`)).toBeNull()
})

test("the collapsed decision index jumps to the event instead of repeating its answer at the top", async () => {
  const { div } = await import("gpui-kit")
  const { threadCards } = await import("../../../packages/herdr-app/src/thread")
  const { ThreadNavigation, readOnlyThread, threadEntry, threadTimeline } = await import("../../../packages/herdr-app/src/thread-view")
  const recorded = await fixtureThread()
  const thread = { ...recorded, entries: recorded.entries.map((line) => ({ ...line, at: "2026-11-20T14:58:00Z" })) }
  const entries = threadCards(thread, task)
  const navigation = new ThreadNavigation()
  const jumped: Array<number> = []
  Object.assign(navigation.scroll, { scroll_to_item: (index: number) => jumped.push(index) })
  const t = resolvePalette({})
  const render = () => div().children(threadTimeline(t, task.id, thread, entries, navigation, (entry, jump) =>
    threadEntry(t, entry, readOnlyThread, { jump })))
  const answer = entries.find(({ line }) => line.kind === "answer")
  if (answer === undefined) throw new Error("Missing fixture answer")
  const link = `decided-owner-${answer.key}`
  const closed = render()
  expect(find(closed, link)).toBeNull()
  click(find(closed, "thread-decisions-toggle"))
  const opened = render()
  expect(wordsOf(opened).filter((word) => word === "Owner 2026-11-20: Accept.")).toEqual(["Owner 2026-11-20: Accept."])
  click(find(opened, link))
  click(find(opened, `entry-${answer.key}-related`))
  expect(jumped).toEqual([4, 2])
})

test("asks without options say No options recorded in both the Thread overlay and Open asks instead of omitting the state", async () => {
  const { div } = await import("gpui-kit")
  const { InboxAnswers, threadBoxes } = await import("../../../packages/herdr-app/src/inbox-view")
  const { threadShown } = await import("../../../packages/herdr-app/src/agents-thread")
  const { ThreadNavigation } = await import("../../../packages/herdr-app/src/thread-view")
  const answers = new InboxAnswers(() => undefined, threadBoxes)
  const item = { ...live, ask: { ...live.ask, options: [] } }
  answers.sync(cx, [item])
  const active = (await fixtureThread()).entries.filter((entry) => entry.kind !== "answer")
  for (const entries of [active, []]) {
    const shown = div().children(threadShown(resolvePalette({}), { ...card, standing: { status: "Awaiting you", waiting: { on: "answer", items: [item] } } }, {
      askMerge: () => undefined, retry: () => undefined
    }, { answers, local: { details: [task] }, told: { of: task.id, reading: { kind: "ok", value: { task: task.id, entries } } }, threadNavigation: new ThreadNavigation() }))
    expect(wordsOf(shown).filter((word) => word === "No options recorded")).toEqual(["No options recorded"])
    expect(find(shown, `send-${askKey}`)).not.toBeNull()
  }
})
