import { type Context, type Element, div } from "gpui-kit"
import { TextView, h_flex, v_flex } from "gpui-base"
import { button, card } from "./kit"
import { hasLinks } from "./links"
import { linkedText } from "./links-view"
import { type LinkPalette, linksOn } from "./palette"
import type { Palette } from "./palette-values"

export type OpenActivityLink = (url: string, cx: Context) => void

export const richBody = (t: Palette, id: string, text: string, open?: OpenActivityLink, links?: LinkPalette): Element =>
  (hasLinks(text)
    ? linkedText(id, text, open, links ?? linksOn(t.background)).id(id)
    : TextView.markdown(id, text).selectable(true).scrollable(false).on_link_click(() => undefined))
    .w_full().min_w_0().whitespace_normal().text_size(13).text_color(t.foreground)

interface ActivityRelation {
  readonly label: string
  readonly open: (cx: Context) => void
}

export interface ActivityMeta {
  readonly who: string
  readonly what: string
  readonly time: { readonly label: string; readonly full: string } | null
  readonly related?: ActivityRelation
}

const metadata = (t: Palette, id: string, meta: ActivityMeta): Element =>
  h_flex().gap(6).flex_wrap().min_w_0().items_center().text_size(12).text_color(t.muted)
    .child(div().text_color(t.foreground).font_semibold().child(meta.who))
    .child(div().child("·"))
    .child(div().min_w_0().whitespace_normal().child(meta.what))
    .children(meta.time === null ? [] : [div().tooltip(meta.time.full).child(meta.time.label)])
    .children(meta.related === undefined ? [] : [button(t, `${id}-related`, meta.related.label, "ghost", 24, meta.related.open)])

export const activityWidth = 600

export const activityRow = (t: Palette, id: string, meta: ActivityMeta, body: ReadonlyArray<Element>, actionable: boolean): Element =>
  (actionable ? card(t) : v_flex()).id(id).w_full().max_w(activityWidth).min_w_0().flex_shrink_0().p(12).gap(6)
    .child(metadata(t, id, meta)).children(body)
