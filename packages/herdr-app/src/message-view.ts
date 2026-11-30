import { div, type Element } from "gpui-kit"
import { TextView, v_flex } from "gpui-base"
import { monospace } from "./fonts"
import { isWebUrl, messageBlocks } from "./message-markdown"
import type { Palette } from "./nova-theme-values"
import { nova, space } from "./nova-tokens"

const richText = (id: string, html: string): Element =>
  TextView.html(id, html).w_full().min_w_0().text_size(nova.size.body)
    .line_height(`${nova.lineHeight.body}px`).font_family(nova.font.richText).scrollable(false)
    .on_link_click((url, cx) => { if (isWebUrl(url)) cx.open_url(url) })

const code = (t: Palette, id: string, text: string): Element =>
  div().id(id).w_full().min_w_0().overflow_x_scrollbar().rounded(nova.radius.md)
    .bg(t.fill).p(space(3)).font_family(monospace()).text_size(nova.size.body)
    .line_height(`${nova.lineHeight.body}px`).whitespace_nowrap().child(text)

export const messageMarkdown = (t: Palette, id: string, source: string): Element =>
  v_flex().w_full().min_w_0().gap(space(2)).children(messageBlocks(source).map((block, index) =>
    block.kind === "code" ? code(t, `${id}-code-${index}`, block.text)
      : richText(`${id}-text-${index}`, block.html)))
