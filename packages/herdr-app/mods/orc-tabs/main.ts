import { type AsyncContext, type Context, type Element, type FocusHandle, View, div } from "gpui-kit"
import { h_flex } from "gpui-base"
import { layout, run, window } from "herdr"
import { button, tab } from "../../src/nova-orc"
import { palette } from "../../src/nova-theme"
import { activeChild, views, viewsStack } from "../../src/views"

const shownView = (): string => activeChild(layout(), viewsStack) ?? views[0].id

const tabModifier = { linux: "Super+", macos: "⌘", windows: "Win+" } satisfies Record<ReturnType<typeof window>["platform"], string>

export default class OrcTabs extends View {
  private readonly focus = new Map<string, FocusHandle>()
  private shown: string | null = null

  override init(_props: unknown, cx: AsyncContext): void {
    for (const { id } of views) this.focus.set(id, cx.focus_handle())
  }

  private followSelection(active: string, cx: Context): void {
    if (this.shown === active) return
    this.shown = active
    const target = this.focus.get(active)
    if (target === undefined || target.is_focused()) return
    const previous = Array.from(this.focus.values()).find(handle => handle.is_focused())
    if (previous === undefined) return
    // Herdr only lets a handle take focus outside render.
    cx.timer.after(0, () => {
      if (shownView() === active && previous.is_focused()) target.focus()
    })
  }

  render(cx: Context): Element {
    const t = palette()
    const active = shownView()
    const modifier = tabModifier[window().platform]
    this.followSelection(active, cx)
    return h_flex().id("root").w_full().h(40).px(10).gap(4).items_center().overflow_x_scroll().bg(t.background).text_size(13)
      .children(views.map(view => {
        const control = tab(t, `tab-${view.id}`, view.label, view.id === active, () =>
          run("layout.select", { stack: viewsStack, child: view.id })).gap(8).child(div().child(modifier + view.key))
        const handle = this.focus.get(view.id)
        return handle === undefined ? control : control.track_focus(handle)
      }))
      .child(div().flex_1())
      .child(button(t, "open-orc-design-system", "Design system", "ghost", 24, () => {
        run("layout.switch", { name: "orc-design-system" })
      }))
  }
}
