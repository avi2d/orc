import { expect, test } from "bun:test"
import { type Node, appSettings, click, cx, node, nodes, press } from "./gpui-fakes"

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

test("the gallery activity link reports its exact web destination instead of opening a browser", async () => {
  const { GalleryExample } = await import("../../../packages/herdr-app/src/gallery-example")
  const { galleryStories } = await import("../../../packages/herdr-app/src/gallery-stories")
  const { linkPalette, palette } = await import("../../../packages/herdr-app/src/palette")
  const story = galleryStories.find((sample) => sample.id === "thread.activity")
  if (story?.component !== "threadDecided") throw new Error("Missing Thread activity story")
  const fixture = new GalleryExample()
  const drawn = fixture.render(palette(), linkPalette("theme"), story)
  const link = linkWithText(drawn, "https://example.invalid/garden/notes")
  if (link === null) throw new Error("Missing the activity link")
  click(link)
  expect(fixture.receipt).toBe("Sample link: https://example.invalid/garden/notes")
})

test("non-web Markdown links cannot open files or relative paths instead of reaching the link action", async () => {
  const { richBody } = await import("../../../packages/herdr-app/src/activity-kit")
  const { palette } = await import("../../../packages/herdr-app/src/palette")
  const receipts: Array<string> = []
  const drawn = richBody(palette(), "non-web", "[Local notes](file:///tmp/notes.md) and [Relative](notes.md)", (url) => receipts.push(url))
  const body = nodes.get(drawn)
  if (body === undefined) throw new Error("Missing Markdown body")
  const open = argument(body, "on_link_click")
  if (typeof open !== "function") throw new Error("Missing Markdown link handler")
  for (const url of ["file:///tmp/notes.md", "notes.md"]) open(url, cx)
  expect(receipts).toEqual([])
})

test("a Markdown entry with a web address draws Markdown and a keyboard-reachable link row instead of raw text alone", async () => {
  const { richBody } = await import("../../../packages/herdr-app/src/activity-kit")
  const { linksOn, palette } = await import("../../../packages/herdr-app/src/palette")
  const url = "https://example.invalid/garden/notes/pull/42"
  const t = palette()
  const receipts: Array<string> = []
  const drawn = richBody(t, "mixed", `Review **this** [pull request](${url}) and ${url}.`, (opened) => receipts.push(opened), linksOn(t.background))
  const markdown = nodes.get(drawn)?.kids.map((kid) => typeof kid === "string" ? null : nodes.get(kid)).find((view) => view?.calls.some(({ name }) => name === "on_link_click"))
  if (markdown === undefined || markdown === null) throw new Error("Missing Markdown body")
  expect(markdown.kids).toEqual([`Review **this** [pull request](${url}) and ${url}.`])
  const link = linkWithText(drawn, url)
  if (link === null) throw new Error("Missing the address link")
  expect(argument(link, "tab_stop")).toBe(true)
  click(link)
  const open = argument(markdown, "on_link_click")
  if (typeof open !== "function") throw new Error("Missing Markdown link handler")
  open(url, cx)
  expect(receipts).toEqual([url, url])
})

test("Paper Thread entries and timeline links keep Paper colours in a dark App instead of the App colours", async () => {
  const { readOnlyThread, ThreadNavigation, threadEntry, threadTimeline } = await import("../../../packages/herdr-app/src/thread-view")
  const { threadCards } = await import("../../../packages/herdr-app/src/thread")
  const { linksOn, palette } = await import("../../../packages/herdr-app/src/palette")
  const { div } = await import("gpui-kit")
  const url = "https://example.invalid/garden/notes/pull/42"
  const previousTheme = appSettings["theme"]
  try {
    appSettings["theme"] = "Paper"
    const t = palette()
    const links = linksOn(t.background)
    appSettings["theme"] = "Graphite"
    const thread = { task: "garden-42", entries: [
      { who: "worker", kind: "note", text: `See ${url}.`, at: null, id: null },
      { who: "user", kind: "answer", text: `Use ${url}.`, at: null, id: null }
    ] } as const
    const cards = threadCards(thread, { hold: null, state: { status: "new" } })
    const look = { links }
    const drawn = [
      ...cards.map((card) => threadEntry(t, card, readOnlyThread, look)),
      div().children(threadTimeline(t, thread.task, thread, cards, new ThreadNavigation(), (card) => threadEntry(t, card, readOnlyThread, look)))
    ]
    for (const element of drawn) {
      const link = linkWithText(element, url)
      if (link === null) throw new Error("Missing Thread link")
      expect({ rest: argument(link, "text_color"), hover: argument(hovered(link), "text_color") }).toEqual({ rest: "#00458f", hover: "#002f66" })
      expect(link.calls.map(({ name }) => name)).toEqual(expect.arrayContaining(["underline", "cursor_pointer"]))
      expect(argument(link, "tab_stop")).toBe(true)
    }
  } finally {
    appSettings["theme"] = previousTheme
  }
})
