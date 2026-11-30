import { expect, test } from "bun:test"
import { galleryStories } from "../../../packages/herdr-app/src/gallery-stories"
import { resolvePalette } from "../../../packages/herdr-app/src/nova-theme-values"
import { click, cx, find, nodes, typeIn } from "./gpui-fakes"

const textOf = (element: object | string): ReadonlyArray<string> =>
  typeof element === "string" ? [element] : nodes.get(element)?.kids.flatMap(textOf) ?? []

test("sample submission cannot send busy fields, read-only threads, or unrelated examples", async () => {
  const { GalleryExample } = await import("../../../packages/herdr-app/src/gallery-example")
  const { linkPalette } = await import("../../../packages/herdr-app/src/nova-theme")
  const fixture = new GalleryExample()
  const t = resolvePalette({})
  const sendable = new Set(["field-with-button.empty", "field-with-button.ready", "thread.question", "thread.reply-failed"])
  for (const story of galleryStories) {
    fixture.reset(story, cx)
    typeIn(fixture.input, "  Compare the colours.  ")
    fixture.submit(story, cx)
    const expected = sendable.has(story.id) ? "Sample answer: Compare the colours." : null
    expect({ id: story.id, receipt: fixture.receipt }).toEqual({ id: story.id, receipt: expected })
    if (story.component === "fieldWithButton") {
      fixture.reset(story, cx)
      typeIn(fixture.input, "  Compare the colours.  ")
      const send = find(fixture.render(t, linkPalette("theme"), story), story.id)
      expect(send).not.toBeNull()
      click(send)
      expect({ id: story.id, receipt: fixture.receipt }).toEqual({ id: story.id, receipt: expected })
    }
  }
  fixture.input.release()
})

test("moving between plain and pictured thread variants draws new content instead of throwing on the pictured option", async () => {
  const { GalleryExample } = await import("../../../packages/herdr-app/src/gallery-example")
  const { linkPalette } = await import("../../../packages/herdr-app/src/nova-theme")
  const fixture = new GalleryExample()
  const t = resolvePalette({})
  const examples = [
    ["thread.note", "The light surface is ready to review."],
    ["thread.question", "B) Review a native screenshot."],
    ["thread.hold", "Waiting to compare light and dark."],
    ["thread.reply-failed", "Could not send the sample answer."],
    ["thread.delivered", "handed to the run that asked"],
    ["thread.withdrawn", "The question no longer needs an answer."]
  ] as const
  try {
    let previous: string | undefined
    for (const [id, expected] of examples) {
      const story = galleryStories.find((candidate) => candidate.id === id)
      if (story === undefined) throw new Error(`Missing ${id}`)
      fixture.reset(story, cx)
      const words = textOf(fixture.render(t, linkPalette("theme"), story))
      expect(words).toContain(expected)
      if (previous !== undefined) expect(words).not.toContain(previous)
      previous = expected
    }
  } finally {
    fixture.input.release()
  }
})
