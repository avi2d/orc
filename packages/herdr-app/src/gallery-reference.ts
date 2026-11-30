import { div, image, type Element } from "gpui-kit"
import { v_flex } from "gpui-base"
import { galleryFrame, type GalleryStory } from "./gallery-stories"
import { button } from "./nova-orc"
import type { Palette } from "./nova-theme-values"

const referenceFor = {
  button: "button",
  field: "input",
  fieldWithButton: "input-group",
  selectTrigger: "select",
  card: "card",
  tab: "tabs",
  kbd: "kbd",
  radio: "radio-group",
  statusDot: "badge",
  checkIcon: "spinner",
  vendorLogo: "avatar",
  alert: "alert",
  uniformRows: "item",
  linkedText: "typography",
  threadEntry: "message",
  threadDecided: "collapsible"
} as const satisfies Record<Exclude<GalleryStory["component"], "conversation">, string>

export const referenceSlug = (story: GalleryStory): string => {
  if (story.component !== "conversation") return referenceFor[story.component]
  return story.specimen === "codeBlock" ? "code-block" : story.specimen
}

export const galleryReference = (t: Palette, story: GalleryStory): Element => {
  const slug = referenceSlug(story)
  const src = `mods/orc-design-system/references/${slug}-${t.mode}.png`
  return v_flex().w(galleryFrame.width).flex_none().gap(6)
    .child(div().text_size(12).text_color(t.muted).child("shadcn reference"))
    .child(image(src).w_full().h(galleryFrame.height))
    .child(button(t, `${story.id}-original`, "Open shadcn reference", "ghost", 24,
      cx => cx.open_url(`https://ui.shadcn.com/docs/components/base/${slug}`)))
}
