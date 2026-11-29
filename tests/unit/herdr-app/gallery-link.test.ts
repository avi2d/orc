import { expect, test } from "bun:test"
import { type Node, appSettings, click, cx, find, node, nodes, press } from "./gpui-fakes"

const linkWithText = (element: object | string, text: string): Node | null => {
  if (typeof element === "string") return null
  const drawn = nodes.get(element)
  if (drawn === undefined) return null
  if (drawn.kids.includes(text)) return drawn
  for (const child of drawn.kids) {
    const found = linkWithText(child, text)
    if (found !== null) return found
  }
  return null
}

const shows = (element: object | string, text: string): boolean =>
  typeof element === "string" ? element === text : nodes.get(element)?.kids.some((kid) => shows(kid, text)) === true

const argument = (view: Node, call: string): unknown => view.calls.find(({ name }) => name === call)?.args[0]

const hovered = (link: Node): Node => {
  const apply = argument(link, "hover")
  const style = node()
  if (typeof apply === "function") apply(style)
  const result = nodes.get(style)
  if (result === undefined) throw new Error("Missing hover style")
  return result
}

test("clicking a gallery link reports the exact destination without opening the browser or including punctuation", async () => {
  const { linkedText } = await import("../../../packages/herdr-app/src/links-view")
  const url = "https://example.invalid/garden/notes/pull/42"
  const receipts: Array<string> = []
  const drawn = linkedText("preview", `Read ${url}: the checks passed.`, (opened) => receipts.push(opened))
  click(linkWithText(drawn, url))
  expect(receipts).toEqual([url])
})

test("the Paper preview in a dark App draws Paper's link colours instead of the dark App's", async () => {
  const { default: DesignSystem } = await import("../../../packages/herdr-app/mods/orc-design-system/main")
  const { linkPalette } = await import("../../../packages/herdr-app/src/palette")
  const url = "https://example.invalid/garden/orchard-runner-with-a-long-project-name/pull/42"
  const gallery = new DesignSystem()
  const previousTheme = appSettings["theme"]
  try {
    appSettings["theme"] = "Paper"
    const activePaper = linkPalette("theme")
    const paperLinks = { rest: activePaper.link, hover: activePaper.linkHover }
    appSettings["theme"] = "Graphite"
    expect(linkPalette("theme")).not.toEqual(activePaper)
    gallery.init({}, cx)
    press(gallery, "gallery-theme-paper")
    press(gallery, "choose-linkedText")
    const link = linkWithText(gallery.render(), url)
    if (link === null) throw new Error("Missing wrapped sample link")
    expect({ rest: argument(link, "text_color"), hover: argument(hovered(link), "text_color") }).toEqual(paperLinks)
    press(gallery, "gallery-page-1")
    const shown = gallery.render()
    expect([shows(shown, paperLinks.rest), shows(shown, paperLinks.hover)]).toEqual([true, true])
  } finally {
    gallery.close(cx)
    appSettings["theme"] = previousTheme
  }
})

test("the gallery activity link reports its web destination without opening a browser or a file URL", async () => {
  const { GalleryExample } = await import("../../../packages/herdr-app/src/gallery-example")
  const { galleryStories } = await import("../../../packages/herdr-app/src/gallery-stories")
  const { linkPalette, palette } = await import("../../../packages/herdr-app/src/palette")
  const story = galleryStories.find((sample) => sample.id === "thread.activity")
  if (story?.component !== "threadDecided") throw new Error("Missing Thread activity story")
  const question = story.thread.entries.find((line) => line.kind === "question")
  if (question?.id == null) throw new Error("Missing sample question")
  const fixture = new GalleryExample()
  const drawn = fixture.render(palette(), linkPalette("theme"), story)
  const body = find(drawn, `question-text-question-${question.id}`)
  if (body === null) throw new Error("Missing the native Markdown body")
  const open = argument(body, "on_link_click")
  if (typeof open !== "function") throw new Error("Missing the native link handler")
  open("file:///tmp/notes.md", cx)
  expect(fixture.receipt).toBeNull()
  open("https://example.invalid/garden/notes", cx)
  expect(fixture.receipt).toBe("Sample link: https://example.invalid/garden/notes")
})
