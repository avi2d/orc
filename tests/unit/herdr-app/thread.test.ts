import { expect, test } from "bun:test"
import { guardJson } from "../../../packages/herdr-app/src/guard"
import { type TaskDetail, answerArgv } from "../../../packages/herdr-app/src/task"
import { thread } from "../../../packages/herdr-app/src/task-guard"
import { type ThreadLine, askText, optionShape, threadCards, threadDecisions } from "../../../packages/herdr-app/src/thread"

const started: TaskDetail = {
  id: "orc-16",
  title: "Ask with pictures",
  kind: "ship",
  body: "",
  created: "2026-11-13T10:00:00.000Z",
  priority: null,
  parent: null,
  dependsOn: [],
  prState: null,
  hold: null,
  parked: null,
  state: { status: "started", account: "main", started: "2026-11-13T10:05:00.000Z" }
}

const askId = "orc-16.ask-1.2026-11-13T11_00_00_000Z"

const line = (kind: ThreadLine["kind"], who: ThreadLine["who"], id: string | null, text: string, at: string | null = "2026-11-13T11:00:00.000Z"): ThreadLine =>
  ({ at, who, kind, id, text })

const pictureAsk = line("question", "worker", askId, "Which layout?\nContext: Two drafts are ready.\nA) Wide (picture: /tmp/wide.png)\nB) Narrow (picture: /tmp/narrow.png)\nC) Neither")

test("shows picture options as tiles and text options as buttons instead of one shape for all", () => {
  const ask = askText(pictureAsk.text)
  expect(ask.question).toBe("Which layout?")
  expect(ask.context).toBe("Two drafts are ready.")
  expect(ask.options.map(optionShape)).toEqual([{ kind: "tile", picture: "/tmp/wide.png" }, { kind: "tile", picture: "/tmp/narrow.png" }, { kind: "button" }])
})

test("shows a missing picture's path in the tile fallback instead of repeating it under a loaded picture", () => {
  const ask = askText("Which layout?\nA) Wide (picture: /tmp/wide.png)\nB) Drop the old flag (picture: docs/flag.png)")
  expect(ask.options.map((option) => option.picture)).toEqual(["/tmp/wide.png", "docs/flag.png"])
  expect(ask.options.every((option) => !option.text.includes("picture:"))).toBe(true)
})

test("keeps a question with lines that only look like options whole instead of cutting options out of it", () => {
  const ask = askText("Pick one\nB) second")
  expect(ask.options).toEqual([])
  expect(ask.question).toBe("Pick one\nB) second")
})

test("answers a clicked worker option through orc backlog answer with the ask id instead of the attention item id", () => {
  const [card] = threadCards({ task: "orc-16", entries: [pictureAsk] }, started)
  const reply = card.reply
  expect(reply).toEqual({ kind: "question", id: "ask-1" })
  expect(reply === null ? null : answerArgv("orc-16", reply, "Wide")).toEqual(["backlog", "answer", "orc-16", "ask-1=Wide"])
})

test("links a decision and late answer to the recorded ask instead of the intervening ask with the same short id", () => {
  const later = line("question", "worker", "orc-16.ask-1.2026-11-13T11_05_00_000Z", "Which tag?", "2026-11-13T11:05:00.000Z")
  const decision = line("decision", "decider", askId, "escalated: needs the owner's eye", "2026-11-13T11:01:00.000Z")
  const answer = line("answer", "user", askId, "Wide", "2026-11-13T11:10:00.000Z")
  const cards = threadCards({ task: "orc-16", entries: [pictureAsk, decision, later, answer] }, started)
  expect(cards.map((card) => [card.line.kind, card.questionKey, card.reply])).toEqual([
    ["question", null, null],
    ["decision", `question-${askId}`, null],
    ["question", null, { kind: "question", id: "ask-1" }],
    ["answer", `question-${askId}`, null]
  ])
})

test("keeps tied events, replaced answers, and undated delivery in CLI order instead of sorting or merging them", () => {
  const at = "2026-11-13T11:02:00.000Z"
  const decision = line("decision", "decider", askId, "answered: the examples use narrow", at)
  const first = line("answer", "decider", askId, "Narrow", at)
  const replacement = line("answer", "user", askId, 'Wide (replaces the agent\'s answer "Narrow")', at)
  const delivered = line("delivered", "beat", askId, "handed to the run that asked", null)
  const note = line("note", "worker", null, "The run can continue.", at)
  const entries = [pictureAsk, decision, first, replacement, delivered, note]
  const told = guardJson(JSON.stringify({ schema: "orc.thread.v1", task: started.id, entries }), thread)
  if (told.kind !== "ok") throw new Error(told.reason)
  const cards = threadCards(told.value, started)
  expect(cards.map((card) => card.line)).toEqual([pictureAsk, decision, first, replacement, delivered, note])
  expect(new Set(cards.map((card) => card.key)).size).toBe(6)
  expect(cards[4]?.questionKey).toBe(`question-${askId}`)
  expect(cards.every((card) => card.reply === null)).toBe(true)

  const { owner, agent } = threadDecisions(told.value)
  expect(owner.map(({ key, words }) => [key, words])).toEqual([[cards[3]?.key, replacement.text]])
  expect(agent.map(({ key, words, basis }) => [key, words, basis])).toEqual([[cards[2]?.key, first.text, decision.text]])
})

test("keeps a withdrawn question in history without offering a reply", () => {
  const withdrawal = line("withdrawn", "beat", askId, "No longer needed", "2026-11-13T11:03:00.000Z")
  const cards = threadCards({ task: "orc-16", entries: [pictureAsk, withdrawal] }, started)
  expect(cards.map((card) => [card.line.kind, card.reply])).toEqual([["question", null], ["withdrawn", null]])
})

test("answers a hold question by its id without the hold generation instead of the thread id", () => {
  const held: TaskDetail = { ...started, state: { status: "new" }, hold: { who: "user", reason: "pick", until: null, at: null, questions: [{ id: "question-1", text: "Which?", asked: null, answer: null }], answer: null } }
  const cards = threadCards({ task: "orc-16", entries: [line("hold", "user", null, "pick"), line("question", "user", "hold-2/question-1", "Which?")] }, held)
  expect(cards.map((card) => card.reply)).toEqual([null, { kind: "question", id: "question-1" }])
})

test("gives the current hold without questions one box instead of none", () => {
  const held: TaskDetail = { ...started, state: { status: "new" }, hold: { who: "user", reason: "waits", until: null, at: null, questions: [], answer: null } }
  expect(threadCards({ task: "orc-16", entries: [line("hold", "user", null, "waits", null)] }, held).map((card) => card.reply)).toEqual([{ kind: "hold" }])
})

test("gives the bare hold reply to the hold with the task's timestamp instead of the last hold in the CLI output", () => {
  const at = "2026-11-13T11:00:00.000Z"
  const held: TaskDetail = { ...started, state: { status: "new" }, hold: { who: "user", reason: "waits", until: null, at, questions: [], answer: null } }
  const current = line("hold", "user", null, "waits", at)
  const historical = line("hold", "user", null, "waited for review", null)
  const pastAnswer = line("answer", "user", null, "Review is done", "2026-11-13T11:05:00.000Z")
  const cards = threadCards({ task: "orc-16", entries: [current, historical, pastAnswer] }, held)
  expect(cards.map((card) => [card.line.text, card.reply])).toEqual([
    ["waits", { kind: "hold" }], ["waited for review", null], ["Review is done", null]
  ])
})

test("names the awaited child of a bare hold instead of giving it an answer box an answer would not start", () => {
  const held: TaskDetail = { ...started, id: "orc-74", kind: "parent", state: { status: "new" }, hold: { who: "user", reason: "held until its parked child orc-78 is closed", until: null, at: null, questions: [], answer: null } }
  const [card] = threadCards({ task: "orc-74", entries: [line("hold", "user", null, "held until its parked child orc-78 is closed", null)] }, held, ["orc-78"])
  expect([card.reply, card.waitsOn]).toEqual([null, ["orc-78"]])
})

test("gives a closed task no answer box instead of one that always fails", () => {
  const closed: TaskDetail = { ...started, state: { status: "closed", account: "main", started: null, outcome: "done", pr: null, report: null, closedAt: "2026-11-13T12:00:00.000Z" } }
  expect(threadCards({ task: "orc-16", entries: [pictureAsk] }, closed).map((card) => card.reply)).toEqual([null])
})

test("decision prompts retain context and answer links without offering a new reply action", () => {
  const task: TaskDetail = { ...started, kind: "decision", title: "Which layout?", body: "# Which layout?\nContext: Two drafts are ready.\nA) Wide\nB) Narrow" }
  for (const answered of [false, true]) {
    const entries = answered ? [line("answer", "user", task.id, "Wide")] : []
    const cards = threadCards({ task: task.id, entries }, task)
    expect(cards[0]?.ask).toEqual({
      question: "Which layout?",
      context: "Two drafts are ready.",
      options: [{ letter: "A", text: "Wide", picture: null }, { letter: "B", text: "Narrow", picture: null }]
    })
    expect(cards.every(card => card.reply === null)).toBe(true)
    if (answered) expect(cards[1]?.questionKey).toBe(cards[0]?.key)
  }
})

test("refuses a thread entry of an unknown kind instead of showing it as plain text", () => {
  const text = JSON.stringify({ schema: "orc.thread.v1", task: "orc-16", entries: [{ at: null, who: "beat", kind: "shout", id: null, text: "x" }] })
  expect(guardJson(text, thread)).toEqual({ kind: "refused", reason: "entries[0].kind is \"shout\", not \"hold\" or \"question\" or \"decision\" or \"answer\" or \"delivered\" or \"withdrawn\" or \"note\"" })
})
