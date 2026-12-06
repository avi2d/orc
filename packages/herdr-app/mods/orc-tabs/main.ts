import { type AsyncContext, type Context, type Element, type FocusHandle, View, div } from "gpui-kit"
import { h_flex } from "gpui-base"
import { layout, nextCommand, openOverlay, run, window } from "herdr"
import { selectChat } from "../../src/chat-focus"
import { inboxRefreshMs, readOpenQuestionCount } from "../../src/inbox-read"
import { tab } from "../../src/nova-orc"
import { palette } from "../../src/nova-theme"
import { novaColors } from "../../src/nova-tokens"
import { counted } from "../../src/review-copy"
import { activeChild, refreshInBackground, type Refreshed } from "../../src/views"
import { chatTabAction, chatView, iconViews, inboxView, keybindingsAction, keybindingsControl, shortcutLabel, tabViews, viewsStack } from "../../src/workspace-shortcuts"

type WorkspaceView = typeof tabViews[number] | typeof iconViews[number]

const shownView = (): string => activeChild(layout(), viewsStack) ?? tabViews[0].id

const openKeybindings = (): void => {
  openOverlay({ mod: keybindingsControl.id, kind: "dialog", width: 380, height: 322 })
}

const badgeLimit = 9

const questionBadge = (t: ReturnType<typeof palette>, count: number): Element => {
  const colors = novaColors[t.mode]
  return div().id("inbox-question-badge").absolute().top(-3).right(-3)
    .min_w(14).h(14).px(2).rounded(7).border(1).border_color(t.background)
    .flex().items_center().justify_center().bg(colors.primary).text_color(colors["primary-foreground"])
    .text_size(10).line_height("10px").child(count > badgeLimit ? `${badgeLimit}+` : String(count))
}

export default class OrcTabs extends View {
  private readonly questions: Refreshed<number | null> = { lastRead: 0, busy: false, reading: null, load: readOpenQuestionCount }
  private readonly focus = new Map<string, FocusHandle>()
  private shown: string | null = null

  override init(_props: unknown, cx: AsyncContext): void {
    for (const { id } of [...tabViews, ...iconViews]) this.focus.set(id, cx.focus_handle())
    refreshInBackground(inboxRefreshMs, cx, this.questions, window() !== null, { everyMs: 2_000, attempts: 5 })
    cx.spawn(async (task) => {
      for (;;) {
        const action = await nextCommand()
        if (action === chatTabAction) selectChat()
        if (action === keybindingsAction) openKeybindings()
        task.notify()
      }
    })
  }

  private followSelection(active: string, cx: Context): void {
    if (this.shown === active) return
    this.shown = active
    if (active === chatView) return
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
    const control = tab(t, `tab-${view.id}`, "icon" in view ? view : view.label, view.id === active, () => {
      if (view.id === chatView) selectChat()
      else if (view.id === keybindingsControl.id) openKeybindings()
      else run(view.binding.command, view.binding.args)
    })
    const platform = window()?.platform
    const shown = control.tooltip(platform === undefined ? view.label : `${view.label} (${shortcutLabel(view.key, platform)})`)
    if ("icon" in view) shown.role("button")
    const count = this.questions.reading
    if (view.id === inboxView.id && count !== null && count > 0) {
      shown.relative().accessibility_label(`${view.label}, ${counted(count, "open question", "open questions")}`).child(questionBadge(t, count))
    }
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
      .children(iconViews.map(view => this.viewControl(t, view, active)))
  }
}
