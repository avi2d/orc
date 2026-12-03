import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { Button, h_flex, v_flex } from "gpui-base"
import { exec, run, settings } from "herdr"
import { button, selectPopup, selectTrigger } from "../../src/nova-orc"
import { novaSelectMenu } from "../../src/nova-select"
import { novaAlert, novaDivider, novaHighlight, novaText } from "../../src/nova-surfaces"
import { palette } from "../../src/nova-theme"
import { nova, novaColors } from "../../src/nova-tokens"
import { parseSettings, type SettingsDocument } from "../../src/settings-data"
import { settingsBeat, settingsDispatch, settingsFiles } from "../../src/settings-view"
import { refreshWhenShown, reloadNow, type ShownRefresh } from "../../src/views"

const sections = ["Files", "Beat status", "Dispatch"] as const
type Section = typeof sections[number]
type Palette = ReturnType<typeof palette>
type Reading =
  | { readonly state: "initial" }
  | { readonly state: "failed"; readonly kind: "command" | "format" }
  | { readonly state: "ready"; readonly document: SettingsDocument }

const loadSettings = (): Promise<Reading> =>
  exec("orc", ["app", "settings", "--json"]).then((result): Reading => {
    if (result.code !== 0) return { state: "failed", kind: "command" }
    const document = parseSettings(result.stdout)
    return document === null ? { state: "failed", kind: "format" } : { state: "ready", document }
  }, (): Reading => ({ state: "failed", kind: "command" }))

export default class OrcSettings extends View {
  private section: Section = sections[0]
  private compact = false
  private selectOpen = false
  private copiedPath: string | null = null
  private readonly data: ShownRefresh<Reading> = {
    visible: false, busy: false, lastRead: 0, reading: { state: "initial" }, load: loadSettings
  }

  override init(_props: unknown, cx: AsyncContext): void {
    refreshWhenShown("orc-settings", 60_000, cx, this.data)
  }

  private select(section: Section, cx: Context): void {
    this.section = section
    this.selectOpen = false
    this.copiedPath = null
    cx.notify()
  }

  private dismiss(cx: Context): void {
    if (!this.selectOpen) return
    this.selectOpen = false
    cx.notify()
  }

  private copy(path: string, cx: Context): void {
    cx.write_to_clipboard(path)
    this.copiedPath = path
    cx.notify()
  }

  private compactNav(t: Palette): Element {
    const width = 180
    const dismiss = (cx: Context): void => this.dismiss(cx)
    const open = this.selectOpen
    const trigger = selectTrigger(t, "section-select", this.section, 32, width, (cx) => {
      this.selectOpen = !open
      cx.notify()
    }, dismiss).accessibility_label(`Settings section: ${this.section}`)
    const menu = open
      ? novaSelectMenu(t.mode, "section-select", width, sections, (section) => section, (section) => section === this.section,
        (section, cx) => this.select(section, cx), dismiss, null)
        .on_key_down((event, cx) => { if (event.key === "escape") { dismiss(cx); cx.stop_propagation() } })
      : null
    return novaDivider(t.mode, h_flex().px(16).py(8).flex_none(), "bottom")
      .child(selectPopup("settings-section-popup", trigger, menu, "top_left"))
  }

  private body(t: Palette): Element {
    const reading = this.data.reading
    switch (reading.state) {
      case "initial": return novaText("Reading local Orc settings…").text_color(t.muted)
      case "failed": return reading.kind === "format"
        ? novaAlert(t.mode, "This App cannot read the Settings data", "Update Orc to the version that installed this layout, then refresh.")
        : novaAlert(t.mode, "Could not read local Orc settings", "Check that Orc is installed and on Herdr’s PATH, then refresh.")
      case "ready": switch (this.section) {
        case "Files": return settingsFiles(t, reading.document, this.copiedPath, (path, cx) => this.copy(path, cx))
        case "Beat status": return settingsBeat(t, reading.document)
        case "Dispatch": return settingsDispatch(t, reading.document)
      }
    }
  }

  render(): Element {
    const t = palette()
    const actions = h_flex().id("settings-actions").gap(8).items_center().flex_none()
      .child(button(t, "open-orc-design-system", "Design system", "secondary", 24, () => {
        run("layout.switch", { name: "orc-design-system" })
      }))
      .child(button(t, "settings-refresh", this.data.busy ? "Refreshing…" : "Refresh", "secondary", 24, this.data.busy ? null : (cx) => {
        reloadNow(cx, this.data)
        cx.notify()
      }))
    const sidebar = novaDivider(t.mode, v_flex().id("settings-sidebar").w(192).h_full().flex_shrink_0().bg(t.background).p(6), "right")
      .children(sections.map(section => novaHighlight(t.mode, Button.new(`nav-${section}`).pressed(section === this.section)
        .w_full().h(26).px(8).items_center().justify_start().rounded(nova.radius.md)
        .border(nova.border).border_color("#00000000").focus(style => style.border_color(novaColors[t.mode].ring)), section === this.section)
        .child(novaText(section)).on_click((_event, cx) => this.select(section, cx))))
      .child(actions.mt_auto())
    const pane = v_flex().id(`settings-${this.section}`).flex_1().min_w_0().min_h_0().overflow_y_scrollbar().p(16)
      .child(v_flex().w_full().max_w(760).gap(12)
        .child(this.body(t)))

    return v_flex().id("orc-settings").size_full().bg(t.background).text_color(t.foreground)
      .on_size_change((size, cx) => {
        const zoom = settings()["zoom"]
        const compact = size.width / (typeof zoom === "number" && zoom > 0 ? zoom : 1) < 640
        if (size.width === 0 || this.compact === compact) return
        this.compact = compact
        this.selectOpen = false
        cx.notify()
      })
      .child(this.compact
        ? v_flex().flex_1().min_h_0()
          .child(h_flex().px(16).py(8).justify_end().child(actions))
          .child(this.compactNav(t)).child(pane)
        : h_flex().flex_1().min_h_0().child(sidebar).child(pane))
  }
}
