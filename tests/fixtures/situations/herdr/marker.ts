import { View, div, type AsyncContext, type Element } from "gpui-kit"
import { appHome, layout, props, shared, theme, themes, writeTextFile } from "herdr"
import { activeChild, viewsStack } from "../../../../packages/herdr-app/src/views"
import { palette } from "../../../../packages/herdr-app/src/nova-theme"

const textProp = (key: string): string => {
  const value: unknown = props()
  if (value === null || typeof value !== "object") return ""
  const prop = Reflect.get(value, key)
  return typeof prop === "string" ? prop : ""
}

const read = (...words: ReadonlyArray<string>): boolean =>
  shared("fixture.read." + JSON.stringify(words)) === true

const ready = (): boolean => {
  const view = textProp("view")
  if (activeChild(layout(), viewsStack) !== view) return false
  const current = theme()
  const selected = themes().find((entry) => entry.name.toLowerCase() === textProp("theme"))
  if (selected === undefined || !Object.entries(selected.colors).every(([key, color]) => current[key] === color)) return false
  if (view === "orc-settings") return read("orc", "app", "settings", "--json")
  if (!read("orc", "backlog", "--json")) return false
  if (view === "orc-inbox") return read("orc", "attention", "--json")
  if (view === "orc-board") return read("orc", "backlog", "thread", textProp("task"), "--json")
  return read("orc", "show", textProp("run"), "--json") && read("orc", "backlog", "thread", textProp("task"), "--json")
}

export default class FixtureLabel extends View {
  ready = false

  override init(_props: unknown, cx: AsyncContext): void {
    cx.timer.every(100, (tick) => {
      if (this.ready || !ready()) return
      this.ready = true
      tick.spawn(() => writeTextFile(appHome() + "/fixture-ready", textProp("theme"), null))
    })
  }

  render(): Element {
    const t = palette()
    return div().size_full().px(12).text_size(12).bg(t.fill).text_color(t.foreground)
      .child("Read-only fixture: " + textProp("id") + " (" + textProp("stage") + ")")
  }
}
