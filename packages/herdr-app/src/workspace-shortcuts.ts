import type { window } from "herdr"

export const viewsStack = "orc-views"
export const orcLayoutKeys = "layout:orc"

export const chatView = "orc-chat"
export const chatTabAction = "chat"
export const keybindingsAction = "keybindings"

type Key = "1" | "2" | "3" | `shift-${"m" | "i" | "," | "h"}`

const selectView = (id: string) => ({ command: "layout.select", args: { stack: viewsStack, child: id } }) as const
const view = <Id extends string>(id: Id, label: string, key: Key) => ({ id, label, key, binding: selectView(id) })

export const tabViews = [
  { id: chatView, label: "Chat", key: "1", binding: `orc-tabs.${chatTabAction}` },
  view("orc-board", "Backlog", "2"),
  view("orc-agents", "Agents", "3")
] as const

export const inboxView = { ...view("orc-inbox", "Inbox", "shift-i"), icon: "inbox" } as const
export const keybindingsControl = {
  id: "orc-keybindings", label: "Keyboard shortcuts", icon: "keyboard", key: "shift-h", binding: `orc-tabs.${keybindingsAction}`
} as const

export const iconViews = [
  { ...view("orc-resources", "Resources", "shift-m"), icon: "monitor" },
  inboxView,
  { ...view("orc-settings", "Settings", "shift-,"), icon: "settings" },
  keybindingsControl
] as const

export const shortcutGroups = [
  { label: "Tabs", entries: tabViews },
  { label: "Toolbar", entries: iconViews }
] as const

type Platform = NonNullable<ReturnType<typeof window>>["platform"]
const modifiers = { linux: "ctrl", macos: "cmd", windows: "ctrl" } satisfies Record<Platform, string>

export const shortcutLabel = (key: Key, platform: Platform): string => {
  const shifted = key.startsWith("shift-")
  const cap = shifted ? key.slice("shift-".length).toUpperCase() : key
  if (platform === "macos") return (shifted ? "⇧⌘" : "⌘") + cap
  return (shifted ? "Ctrl+Shift+" : "Ctrl+") + cap
}

const bindingKeys = (key: Key): ReadonlyArray<string> => {
  const keys = [...new Set(Object.values(modifiers))].map(modifier => `${modifier}-${key}`)
  // X11 reports Shift+comma as less-than without the Shift modifier.
  return key === "shift-," ? [...keys, "ctrl-<"] : keys
}

export const appKeys = {
  [orcLayoutKeys]: Object.fromEntries(shortcutGroups.flatMap(({ entries }) => entries.flatMap(({ key, binding }) =>
    bindingKeys(key).map(chord => [chord, binding] as const))))
}
