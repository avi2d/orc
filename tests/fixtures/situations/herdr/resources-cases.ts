import type { Bounds } from "./case-image"
import type { VisualCase, VisualFrame, VisualStep } from "./native-cases"

type Check = VisualFrame["checks"][number]
type Checks = VisualFrame["checks"]

const text = (element: string, expected: string, bounds: Bounds): Check => ({ kind: "text", element, expected, bounds })
const duration = (element: string, expected: string, bounds: Bounds): Check => ({ kind: "duration", element, expected, bounds })
const line = (element: string, expected: string, y: number, right = 700): Check => text(element, expected, [21, y - 9, right, y + 10])

const open = (first: Check, ...rest: Check[]): VisualStep =>
  ({ frames: [{ input: { kind: "clickPoint", point: [1280, 44], label: "Resources" }, checks: [first, ...rest] }] })

const inspect = (checks: Checks): VisualStep => ({ frames: [{ input: { kind: "inspect" }, checks }] })

const quotaRow = (name: string, y: number, window: string, used: string, resets: string): Checks => [
  text("Account", name, [21, y - 9, 160, y + 10]),
  text(name + " window", window, [177, y - 9, 284, y + 10]),
  text(name + " used", used, [420, y - 9, 470, y + 10]),
  duration(name + " resets", resets, [488, y - 9, 570, y + 10])
]

const monthly = quotaRow("opencode-go", 220, "month", "40%", "3d 0h")

const machineRow = (name: string, y: number, [cores, load, memory, disk, runs]: readonly [string, string, string, string, string]): Checks => [
  text("Machine", name, [43, y - 9, 160, y + 10]),
  text(name + " cores", cores, [177, y - 9, 245, y + 10]),
  text(name + " load", load, [253, y - 9, 322, y + 10]),
  text(name + " memory", memory, [329, y - 9, 448, y + 10]),
  text(name + " disk", disk, [455, y - 9, 576, y + 10]),
  text(name + " Orc runs", runs, [581, y - 9, 653, y + 10])
]

const onlineMachines: Checks = [
  ...machineRow("local", 358, ["10", "4.06", "8 / 16 GiB", "370 / 460 GiB", "2"]),
  ...machineRow("build-box", 384, ["16", "18.50", "40 / 64 GiB", "1200 / 1863 GiB", "1"])
]

export const resourcesCases = {
  "ORC-8": {
    driver: "visual", situation: "resources-quota", stage: "before", steps: [
      open(...quotaRow("claude", 186, "session", "20%", "3h 10m"), ...monthly),
      inspect(onlineMachines)
    ]
  },
  "ORC-9": {
    driver: "visual", situation: "resources-report", stage: "before", steps: [
      open(line("Quota source failure", "orc-dash read no quota:", 164), line("Quota source reason", "No subscription source answered.", 190)),
      inspect([line("Machine source failure", "orc-dash read no resources:", 304), line("Machine source reason", "No machine source answered.", 330)])
    ]
  },
  "ORC-25": {
    driver: "visual", situation: "resources-quota", stage: "after", steps: [
      open(...quotaRow("claude", 186, "session", "95%", "3h 10m"), ...monthly,
        duration("claude runs out", "0h 5m", [585, 177, 660, 196]))
    ]
  },
  "ORC-26": {
    driver: "visual", situation: "resources-account", stage: "before", steps: [
      open(...quotaRow("claude", 186, "session", "100%", "3h 10m"),
        text("claude runs out", "now", [585, 177, 660, 196]))
    ]
  },
  "ORC-27": {
    driver: "visual", situation: "resources-account", stage: "after", steps: [
      open(text("Account", "claude", [21, 177, 160, 196]),
        text("claude quota reason", "subquo reads main unavailable: auth_required", [177, 177, 658, 196]),
        text("Account", "codex", [21, 213, 160, 232]),
        text("codex quota reason", "subquo has no usable windows for codex", [177, 213, 658, 232]),
        text("Account", "opencode-go", [21, 248, 160, 267]),
        text("opencode-go quota reason", "the quota report holds no window for it", [177, 248, 658, 267]))
    ]
  },
  "ORC-28": {
    driver: "visual", situation: "resources-machines", stage: "before", steps: [
      open(...machineRow("build-box", 409, ["—", "—", "—", "—", "—"]),
        line("Machine failure reason", "build-box: machine is offline", 466))
    ]
  },
  "ORC-29": {
    driver: "visual", situation: "resources-machines", stage: "after", steps: [
      open(line("Subscriptions", "No accounts in the quota report", 164),
        line("Machines", "No machines in the resource report", 284))
    ]
  },
  "ORC-55": {
    driver: "visual", situation: "resources-report", stage: "after", steps: [
      open(line("Quota document error", "orc-dash report subscription-overview printed a document this view cannot read: sources.quota is missing", 134),
        line("Machine document error", "orc-dash report machine-overview printed a document this view cannot read: sources.resources is missing", 218))
    ]
  },
  "ORC-57": {
    driver: "visual", situation: "resources-peer", stage: "after", steps: [
      open(line("Remote quota warning", "build-box: quota reading is stale", 247)),
      { stage: "before", ...open(...quotaRow("peer-codex", 254, "peer-hour", "35%", "1h 0m"),
        { kind: "omits", target: ["quotaWarning", "build-box: quota reading is stale"] }) }
    ]
  }
} satisfies Readonly<Record<string, VisualCase>>
