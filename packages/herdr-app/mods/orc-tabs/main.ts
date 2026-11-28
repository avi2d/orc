import { type Element, View, div } from "gpui-kit"
import { h_flex } from "gpui-base"
import { layout, run } from "herdr"
import { button, tab } from "../../src/kit"
import { palette } from "../../src/palette"
import { activeChild, views, viewsStack } from "../../src/views"

export default class OrcTabs extends View {
  render(): Element {
    const t = palette()
    const active = activeChild(layout(), viewsStack) ?? views[0].id
    return h_flex().id("root").w_full().h(40).px(10).gap(4).items_center().overflow_x_scroll().bg(t.chrome).text_size(13)
      .children(views.map((view) => tab(t, `tab-${view.id}`, view.label, view.id === active, () =>
        run("layout.select", { stack: viewsStack, child: view.id }))
        .gap(8).child(div().text_color(t.muted).child(view.key))))
      .child(div().flex_1())
      .child(button(t, "open-orc-design-system", "Design system", "ghost", 24, () => {
        run("layout.switch", { name: "orc-design-system" })
      }))
  }
}
