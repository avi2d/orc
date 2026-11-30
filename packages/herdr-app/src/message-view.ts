import { div, type Element } from "gpui-kit"
import { TextView, h_flex, v_flex } from "gpui-base"
import { codeBlock } from "./conversation-kit"
import { isWebUrl, messageBlocks, type MessageBlock } from "./message-markdown"
import type { Palette } from "./nova-theme-values"
import { nova, space } from "./nova-tokens"

const richText = (id: string, html: string): Element =>
  TextView.html(id, html).w_full().min_w_0().text_size(nova.size.body)
    .line_height(`${nova.lineHeight.body}px`).font_family(nova.font.sans).scrollable(false)
    .on_link_click((url, cx) => { if (isWebUrl(url)) cx.open_url(url) })

const copiedBlocks = new WeakMap<MessageBlock, Map<string, symbol>>()

const blocksView = (t: Palette, id: string, blocks: readonly MessageBlock[]): Element =>
  v_flex().w_full().min_w_0().gap(space(2)).children(blocks.map((block, index) => {
    const key = `${id}-${index}`
    switch (block.kind) {
      case "rich": return richText(`${id}-text-${index}`, block.html)
      case "code": return codeBlock(t, `${id}-code-${index}`, block.title, block.text, copiedBlocks.get(block)?.has(key) === true, cx => {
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
        .child(blocksView(t, `${key}-quote`, block.blocks))
      case "list": return v_flex().w_full().min_w_0().gap(space(2)).children(block.items.map((item, itemIndex) =>
        h_flex().w_full().min_w_0().items_start().gap(space(2))
          .child(div().flex_shrink_0().text_size(nova.size.body).line_height(`${nova.lineHeight.body}px`)
            .child(item.checked === null ? block.start === null ? "•" : `${block.start + itemIndex}.` : item.checked ? "☑" : "☐"))
          .child(blocksView(t, `${key}-item-${itemIndex}`, item.blocks))))
    }
  }))

export const messageMarkdown = (t: Palette, id: string, source: string): Element =>
  blocksView(t, id, messageBlocks(source))
