import { div, type Color, type Element } from "gpui-kit"
import { TextView, h_flex, v_flex } from "gpui-base"
import { codeBlock } from "./conversation-kit"
import { isWebUrl, messageBlocks, proseHtml, type MessageBlock } from "./message-markdown"
import type { Palette } from "./nova-theme-values"
import { nova, space } from "./nova-tokens"

const selectableHtml = (id: string, html: string): Element =>
  TextView.html(id, html).min_w_0().scrollable(false).selectable(true)
    .on_link_click((url, cx) => {
      cx.stop_propagation()
      if (isWebUrl(url)) cx.open_url(url)
    })

export const messageProse = (id: string, text: string): Element => selectableHtml(id, proseHtml(text))

const richText = (id: string, html: string, ink: Color): Element =>
  selectableHtml(id, html).w_full().text_size(nova.size.body).text_color(ink)
    .line_height(`${nova.lineHeight.body}px`).font_family(nova.font.sans)

const copiedBlocks = new WeakMap<MessageBlock, Map<string, symbol>>()

const blocksView = (t: Palette, id: string, blocks: readonly MessageBlock[], ink: Color): Element =>
  v_flex().w_full().min_w_0().gap(space(2)).children(blocks.map((block, index) => {
    const key = `${id}-${index}`
    switch (block.kind) {
      case "rich": return richText(`${id}-text-${index}`, block.html, ink)
      case "code": return codeBlock(t, `${id}-code-${index}`, block.title, block.text, copiedBlocks.get(block)?.has(key) === true, cx => {
        cx.stop_propagation()
        const copies = copiedBlocks.get(block) ?? new Map<string, symbol>()
        const copy = Symbol()
        copies.set(key, copy)
        copiedBlocks.set(block, copies)
        cx.notify()
        cx.timer.after(2000, () => {
          if (copies.get(key) !== copy) return
          copies.delete(key)
          cx.notify()
        })
      })
      case "quote": return v_flex().w_full().min_w_0().border_l(nova.border).border_color(t.border).pl(space(3))
        .child(blocksView(t, `${key}-quote`, block.blocks, ink))
      case "list": return v_flex().w_full().min_w_0().gap(space(2)).children(block.items.map((item, itemIndex) =>
        h_flex().w_full().min_w_0().items_start().gap(space(2))
          .child(div().flex_shrink_0().text_size(nova.size.body).text_color(ink).line_height(`${nova.lineHeight.body}px`)
            .child(item.checked === null ? block.start === null ? "•" : `${block.start + itemIndex}.` : item.checked ? "☑" : "☐"))
          .child(blocksView(t, `${key}-item-${itemIndex}`, item.blocks, ink))))
    }
  }))

export const messageMarkdown = (t: Palette, id: string, source: string, ink: Color = t.foreground): Element =>
  blocksView(t, id, messageBlocks(source), ink)
