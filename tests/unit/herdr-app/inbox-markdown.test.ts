import { expect, test } from "bun:test"
import { find, loadAttention } from "./gpui-fakes"

test("The Inbox question keeps Markdown paragraphs separate instead of drawing one flat question", async () => {
  const { default: OrcInbox } = await import("../../../packages/herdr-app/mods/orc-inbox/main")
  const { inbox } = await loadAttention()
  const item = inbox.items.find(entry => entry.task === "garden-8")
  if (item === undefined) throw new Error("Missing worker question")
  const view = new OrcInbox()
  view.reading = { kind: "ok", value: { ...inbox, items: [{ ...item, ask: { ...item.ask, question: "aaa\n\nbbb" } }] } }
  const about = find(view.render(), `question-${item.key}-text-0`)
  expect(about?.kids).toEqual(["<p>aaa</p>\n<p>bbb</p>\n"])
  expect(about?.calls.find(call => call.name === "text_size")?.args).toEqual([13])
})
