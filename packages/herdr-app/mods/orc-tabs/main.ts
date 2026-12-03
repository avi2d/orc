import { type AsyncContext, type Context, type Element, type FocusHandle, View } from "gpui-kit"
import { h_flex } from "gpui-base"
import { layout, run, window } from "herdr"
import { tab } from "../../src/nova-orc"
import { palette } from "../../src/nova-theme"
import { activeChild, iconViews, tabViews, viewsStack } from "../../src/views"

type WorkspaceView = typeof tabViews[number] | typeof iconViews[number]

const shownView = (): string => activeChild(layout(), viewsStack) ?? tabViews[0].id

const tabModifier = { linux: "Super+", macos: "⌘", windows: "Ctrl+" } satisfies Record<ReturnType<typeof window>["platform"], string>

export default class OrcTabs extends View {
  private readonly focus = new Map<string, FocusHandle>()
  private shown: string | null = null

  override init(_props: unknown, cx: AsyncContext): void {
    for (const { id } of [...tabViews, ...iconViews]) this.focus.set(id, cx.focus_handle())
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

  private viewControl(t: ReturnType<typeof palette>, view: WorkspaceView, active: string): Element {
    const control = tab(t, `tab-${view.id}`, "icon" in view ? view : view.label, view.id === active, () =>
      run("layout.select", { stack: viewsStack, child: view.id }))
    const key = tabModifier[window().platform] + view.key
    const shown = control.tooltip(`${view.label} (${key})`)
    if ("icon" in view) shown.role("button")
    const handle = this.focus.get(view.id)
    return handle === undefined ? shown : shown.track_focus(handle)
  }

  render(cx: Context): Element {
    const t = palette()
    const active = shownView()
    this.followSelection(active, cx)
    const tabs = h_flex().id("workspace-tabs").flex_1().min_w_0().gap(4).items_center().overflow_x_scroll()
      .children(tabViews.map(view => this.viewControl(t, view, active)))
    return h_flex().id("root").w_full().h(40).px(10).gap(4).items_center().bg(t.background).text_size(13)
      .child(tabs)
      .child(tab(t, "open-orc-chat", { label: "Open Orc chat", icon: "message-circle" }, false, () => run("orc-drawer.toggle")).tooltip("Open Orc chat"))
      .children(iconViews.map(view => this.viewControl(t, view, active)))
  }
}
