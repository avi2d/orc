import { expect, test } from "bun:test"
import fixture from "../../fixtures/attention/herdr-app.json"
import { click, documents, find, nodes, sessionFiles, setAttentionDocuments, spawned } from "./gpui-fakes"

const wordsOf = (element: object | string): ReadonlyArray<string> =>
  typeof element === "string" ? [element] : (nodes.get(element)?.kids ?? []).flatMap(wordsOf)

test("opening an agent decision removes it after a reload instead of clearing other Inbox questions", async () => {
  const { default: OrcInbox } = await import("../../../packages/herdr-app/mods/orc-inbox/main")
  const [decided] = fixture.decided
  const command = `orc backlog thread ${decided.task} --json`
  const row = `open-decision-${decided.id}`
  setAttentionDocuments()
  documents.set(command, { schema: "orc.thread.v1", task: decided.task, entries: [
    { id: decided.id, kind: "question", who: "worker", at: decided.asked, text: decided.text },
    { id: decided.id, kind: "answer", who: "decider", at: decided.answer.at, text: decided.answer.words }
  ] })
  const view = new OrcInbox()
  try {
    view.reading = await view.load()
    expect(find(view.render(), row)).not.toBeNull()
    spawned.length = 0
    click(find(view.render(), row))
    await Promise.all(spawned)
    const detail = wordsOf(view.render())
    expect(detail).toEqual(expect.arrayContaining(["Back", `<p>${decided.text}</p>\n`, `<p>${decided.answer.words}</p>\n`]))
    expect(detail).not.toContain("Thread")
    spawned.length = 0
    click(find(view.render(), "back-to-inbox"))
    await Promise.all(spawned)
    const restarted = new OrcInbox()
    restarted.reading = await restarted.load()
    expect(find(restarted.render(), row)).toBeNull()
    expect(wordsOf(restarted.render())).toEqual(expect.arrayContaining(["No new agent decisions", "<p>Where should the bench go?</p>\n"]))
  } finally {
    documents.clear()
    sessionFiles.clear()
  }
})

test("the decision detail formats the title, question, and current answer instead of showing Markdown punctuation", async () => {
  const { default: OrcInbox } = await import("../../../packages/herdr-app/mods/orc-inbox/main")
  const [decided] = fixture.decided
  const question = "**foo bar**"
  const words = "*foo bar*"
  const view = new OrcInbox()
  view.decisionReview.screen = {
    kind: "ready",
    target: { id: decided.id, task: decided.task, title: "`foo`", answer: { at: decided.answer.at, decider: "agent", inferred: false, words } },
    detail: { question, context: null, reason: null, answer: { kind: "agent", words, replacement: null } },
    editor: { kind: "closed" }
  }
  const page = view.render()
  const title = find(page, "decision-title-text-0")
  expect(title?.kids).toEqual(["<p><code>foo</code></p>\n"])
  expect(title?.calls.find(call => call.name === "text_size")?.args).toEqual([13])
  expect(find(page, "decision-question-text-0")?.kids).toEqual(["<p><strong>foo bar</strong></p>\n"])
  expect(find(page, "decision-decider-answer-text-0")?.kids).toEqual(["<p><em>foo bar</em></p>\n"])
})

test("a missing Thread decision leaves its Inbox row unread instead of marking it seen", async () => {
  const { default: OrcInbox } = await import("../../../packages/herdr-app/mods/orc-inbox/main")
  const [decided] = fixture.decided
  const row = `open-decision-${decided.id}`
  setAttentionDocuments()
  documents.set(`orc backlog thread ${decided.task} --json`, { schema: "orc.thread.v1", task: decided.task, entries: [] })
  const view = new OrcInbox()
  try {
    view.reading = await view.load()
    spawned.length = 0
    click(find(view.render(), row))
    await Promise.all(spawned)
    expect(wordsOf(view.render())).toContain("This decision is no longer in the task’s thread.")
    spawned.length = 0
    click(find(view.render(), "back-to-inbox"))
    await Promise.all(spawned)
    expect(find(view.render(), row)).not.toBeNull()
  } finally {
    documents.clear()
    sessionFiles.clear()
  }
})
