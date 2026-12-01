import { expect, test } from "bun:test"
import { documents, find, sharedValues } from "./gpui-fakes"

test("Resources shows a quota report link without Markdown punctuation or dropping its query and fragment", async () => {
  const { default: OrcResources } = await import("../../../packages/herdr-app/mods/orc-resources/main")
  const command = "orc-dash report subscription-overview"
  const key = "orc.resources.subscription-overview"
  sharedValues.delete(key)
  documents.set(command, {
    schemaVersion: 1, generatedAt: "2026-01-03T11:00:00Z",
    sources: { quota: { status: "failed", error: "[link](https://example.com?foo=3#frag)" } }
  })
  try {
    const view = new OrcResources()
    view.subscriptions.reading = await view.subscriptions.load()
    expect(find(view.render(), "quota-error-text-0")?.kids)
      .toEqual(['<p><a href="https://example.com?foo=3#frag">link</a></p>\n'])
  } finally {
    documents.delete(command)
    sharedValues.delete(key)
  }
})
