import { contains, omits, press, visual, withDialogOpen, type Check } from "./visual-case"

const shortcut = (label: string, keys: string, y: number): readonly Check[] => [
  { kind: "text", element: label + " shortcut label", expected: label, bounds: [520, y - 10, 760, y + 10] },
  { kind: "keys", element: label + " shortcut keys", expected: keys, bounds: [790, y - 8, 872, y + 8] }
]
const tabShortcuts = [...shortcut("Chat", "Ctrl+1", 367), ...shortcut("Backlog", "Ctrl+2", 399), ...shortcut("Agents", "Ctrl+3", 431)]
const toolbarShortcuts = [
  ...shortcut("Resources", "Ctrl+Shift+M", 489), ...shortcut("Inbox", "Ctrl+Shift+I", 521),
  ...shortcut("Keyboard shortcuts", "Ctrl+Shift+H", 553), ...shortcut("Settings", "Ctrl+Shift+,", 585)
]
const openDialog = (...rows: Check[]) => withDialogOpen(press("ctrl+shift+h", contains("shortcuts", "Keyboard shortcuts"), ...rows))

export const keybindingCases = {
  "ORC-12": visual("decider-escalated", [
    [...press("ctrl+2", contains("boardPlannedHeader", "Planned")), ...press("ctrl+3", contains("runs", "garden-5-publish-the-spring")),
      ...press("ctrl+1", contains("view", "Chat is unavailable in saved situations"))],
    openDialog(...tabShortcuts)
  ]),
  "ORC-37": visual("decider-escalated", [
    openDialog(...tabShortcuts, ...toolbarShortcuts),
    press("Escape", omits("view", "Keyboard shortcuts"))
  ]),
  "ORC-38": visual("decider-escalated", [
    [...press("ctrl+shift+m", contains("view", "Subscriptions")), ...press("ctrl+shift+i", contains("inbox", "Agent decisions"))],
    press("ctrl+shift+comma", contains("settingsSidebar", "Files"))
  ])
}
