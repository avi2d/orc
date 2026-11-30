import { expect, test } from "bun:test"
import { galleryStories } from "../../../packages/herdr-app/src/gallery-stories"
import { galleryComponents } from "../../../packages/herdr-app/src/gallery-selection"
import { resolvePalette } from "../../../packages/herdr-app/src/nova-theme-values"

test("Paper and Graphite draw Nova surfaces instead of host terminal colours", () => {
  expect(resolvePalette({ background: "#17191d", foreground: "#eeeeef", ansi0: "#334455" }))
    .toMatchObject({ mode: "dark", background: "#0a0a0a", raised: "#171717", foreground: "#fafafa" })
  expect(resolvePalette({ background: "#ffffff", foreground: "#1b1b1e", ansi0: "#123456" }))
    .toMatchObject({ mode: "light", background: "#ffffff", raised: "#ffffff", foreground: "#0a0a0a" })
})

test("an invalid host background does not choose Nova light mode from an unrelated host colour", () => {
  for (const background of [undefined, "rgb(255, 255, 255)"]) {
    expect(resolvePalette({ background, foreground: "#ffffff" }).mode).toBe("dark")
  }
})

test("the catalog does not split the approved select and button into a second kit or drop either example", () => {
  const onSamePage = (orc: string, approved: string): void => {
    const page = galleryComponents.find(entry => entry.stories.some(story => story.id === orc))
    expect(page?.stories.map(story => story.id)).toContain(approved)
  }
  onSamePage("select-trigger.24", "nova.select")
  onSamePage("button.32.primary.enabled", "conversation.button")
  expect(galleryComponents.map(page => page.label)).not.toContain("shadcn components")
  expect(galleryComponents.flatMap(page => page.stories.map(story => story.id)).sort())
    .toEqual(galleryStories.map(story => story.id).sort())
})

test("the gallery catalog does not omit a component or reuse an example address", () => {
  const ids = galleryStories.map((story) => story.id)
  expect(new Set(ids).size).toBe(ids.length)
  expect(new Set(galleryStories.map((story) => story.component))).toEqual(new Set([
    "alert", "button", "card", "checkIcon", "conversation", "field", "fieldWithButton", "kbd", "linkedText",
    "radio", "selectTrigger", "statusDot", "tab", "threadDecided", "threadEntry", "uniformRows", "vendorLogo"
  ]))
})

test("button examples keep their stable addresses and do not swap enabled and disabled states", () => {
  const buttons = galleryStories.filter((story) => story.component === "button")
  for (const size of [24, 32]) {
    for (const look of ["primary", "secondary", "ghost"]) {
      const shown = buttons.filter((story) => story.size === size && story.look === look)
      expect(shown.map((story) => ({ id: story.id, disabled: story.disabled })).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
        { id: `button.${size}.${look}.disabled`, disabled: true },
        { id: `button.${size}.${look}.enabled`, disabled: false }
      ])
    }
  }
})
