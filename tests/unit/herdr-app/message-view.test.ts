import { expect, test } from "bun:test"
import { resolvePalette } from "../../../packages/herdr-app/src/nova-theme-values"
import { cx, find } from "./gpui-fakes"

test("opens the full HTTP destination rather than the label or a non-web destination", async () => {
  const { messageMarkdown } = await import("../../../packages/herdr-app/src/message-view")
  const url = "https://example.com?foo=3#frag"
  const t = resolvePalette({})
  const rich = find(messageMarkdown(t, "message", `[link](${url})`), "message-text-0")
  const onLink = rich?.calls.find(call => call.name === "on_link_click")?.args[0]
  if (typeof onLink !== "function") throw new Error("Missing link handler")
  const opened: string[] = []
  const context = { ...cx, open_url: (destination: string) => { opened.push(destination) } }
  onLink(url, context)
  onLink("file:///tmp/example", context)
  expect(opened).toEqual([url])
})
