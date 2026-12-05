import { expect, test } from "bun:test"
import { checkedRadio, click, cx, documents, execReplies, executed, find, loadAttention, setAttentionDocuments, spawned } from "./gpui-fakes"

test("selecting rerun in either surface does not answer the Event until Send answer", async () => {
  const { InboxAnswers, threadBoxes } = await import("../../../packages/herdr-app/src/inbox-view")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  const { inbox } = await loadAttention()
  const item = inbox.items.find(entry => entry.task === "garden-2")
  if (item === undefined) throw new Error("Missing run failure")
  const command = "orc attention answer garden-2.run-died rerun"
  const pick = `run-died-${item.key}-pick-A`
  const send = `send-${item.key}`
  execReplies.set(command, Promise.resolve({ code: 0, stdout: "", stderr: "" }))
  try {
    for (const surface of ["Thread", "Inbox"]) {
      const answers = new InboxAnswers(() => undefined, surface === "Thread" ? threadBoxes : undefined)
      answers.sync(cx, [item])
      const render = () => surface === "Thread" ? answers.askCard(palette(), item, () => undefined)
        : answers.item(palette(), item, () => undefined)
      const before = executed.length
      expect(checkedRadio(render(), pick)).toBe(false)
      click(find(render(), pick))
      expect(checkedRadio(render(), pick)).toBe(true)
      expect(executed.slice(before)).toEqual([])
      click(find(render(), send))
      await Promise.all(spawned.splice(0))
      expect(executed.slice(before)).toEqual([command])
    }
  } finally {
    execReplies.delete(command)
  }
})

test("the actionable run failure replaces its matching history entry, not a different run's failure", async () => {
  const { readLocalAgents } = await import("../../../packages/herdr-app/src/agents-read")
  const { threadShown } = await import("../../../packages/herdr-app/src/agents-thread")
  const { ThreadTimeline } = await import("../../../packages/herdr-app/src/thread-timeline")
  const { InboxAnswers, threadBoxes } = await import("../../../packages/herdr-app/src/inbox-view")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  const { agents } = await loadAttention()
  const card = agents.cards.find(entry => entry.id === "garden-2")
  if (card === undefined) throw new Error("Missing run failure card")
  setAttentionDocuments()
  try {
    const local = await readLocalAgents()
    if (local.kind !== "ok") throw new Error("Missing backlog")
    const current = { who: "beat", kind: "question", id: "garden-2.run-died", at: null, text: "The run failed." } as const
    const earlier = { ...current, id: "garden-2.run-died.earlier" }
    const rows = threadShown(palette(), card, { askMerge: () => undefined, retry: () => undefined }, {
      local: local.value, answers: new InboxAnswers(() => undefined, threadBoxes), timeline: new ThreadTimeline(),
      told: { of: "garden-2", reading: { kind: "ok", value: { task: "garden-2", entries: [earlier, current] } } }
    })
    expect(rows.rows).toHaveLength(2)
    expect(find(rows.rows[0], "garden-2-question-garden-2.run-died.earlier-heading")).not.toBeNull()
    expect(find(rows.rows[1], "run-died-garden-2/garden-2.run-died-heading")).not.toBeNull()
  } finally {
    documents.clear()
  }
})

test("Technical details hides stale queue bookkeeping without dropping the failed run ID or commands", async () => {
  const { InboxAnswers } = await import("../../../packages/herdr-app/src/inbox-view")
  const { inboxItems } = await import("../../../packages/herdr-app/src/inbox")
  const { palette } = await import("../../../packages/herdr-app/src/nova-theme")
  const log = [
    "the run on the worker died: The login expired.",
    "",
    "queued garden-9 as pueue task 42 in group fixture",
    "sign in again before rerunning",
    "orc log fixture-run <step-id> prints the log of one step."
  ]
  const [item] = inboxItems([], [{
    id: "garden-9.run-died.lab", task: "garden-9", asked: "2026-01-15T11:22:15Z", owner: "user", kind: "run-died",
    subject: "the run of garden-9 on the worker", text: log.join("\n"), options: [], recommendation: null, decision: null, overdueSeconds: null
  }])
  const view = new InboxAnswers(() => undefined)
  const render = () => view.item(palette(), item, () => undefined)
  const id = "run-died-garden-9/garden-9.run-died.lab"
  expect(find(render(), `${id}-cause`)?.kids).toEqual(["<p>The login expired.</p>\n"])
  expect(find(render(), `${id}-evidence-source`)).toBeNull()
  click(find(render(), `${id}-details`))
  expect(find(render(), `${id}-evidence-source`)?.calls.find(call => call.name === "markdown")?.args).toEqual([
    "```\nsign in again before rerunning\norc log fixture-run <step-id> prints the log of one step.\n```"
  ])
})
