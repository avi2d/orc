import type { SituationId, Stage } from "../manifest"

export const lineRegions = {
  threadClose: [461, 396, 587, 414],
  inboxClose: [239, 359, 363, 377],
  recommendationLabel: [408, 379, 500, 394],
  inboxSend: [1094, 495, 1182, 514],
  configLabel: [214, 141, 363, 169],
  dispatchLabel: [214, 230, 410, 259],
  projectsLabel: [214, 319, 385, 348],
  waitLabel: [214, 407, 441, 436],
  reportBadge: [429, 85, 531, 100],
  waitTaskOneTitle: [214, 217, 400, 240],
  waitTaskOneId: [214, 240, 290, 260],
  waitTaskTwoTitle: [214, 274, 400, 296],
  waitTaskTwoId: [214, 297, 290, 317],
  settingsRefresh: [124, 873, 179, 891],
  firstMachine: [239, 91, 396, 108],
  secondMachine: [239, 154, 397, 172],
  thirdMachine: [239, 217, 410, 235],
  recordedChoice: [483, 350, 590, 369],
  checksLog: [378, 270, 610, 292],
  quotaWarning: [21, 272, 700, 291]
} as const

export const regions = {
  ...lineRegions,
  runs: [5, 120, 359, 420],
  runHeader: [375, 70, 1380, 161],
  thread: [375, 200, 1392, 888],
  inbox: [180, 64, 1220, 888],
  settingsSidebar: [4, 65, 185, 150],
  configRow: [214, 168, 950, 191],
  dispatchRow: [214, 257, 950, 282],
  projectsRow: [214, 346, 950, 371],
  waitRow: [214, 435, 950, 461],
  waitGroups: [211, 149, 962, 430]
} as const

export type Region = keyof typeof regions
export type Target = readonly [region: Region, label: string]
type TargetCheck =
  | { readonly kind: "contains" | "omits" | "once" | "clipboard"; readonly target: Target }
  | { readonly kind: "beside"; readonly target: Target; readonly neighbor: Target }
  | { readonly kind: "radio" | "button"; readonly target: Target; readonly active: boolean }

export type Bounds = readonly [number, number, number, number]

interface FieldCheck {
  readonly element: string
  readonly bounds: Bounds
  readonly expected: string
}

export type Check = TargetCheck | (FieldCheck & { readonly kind: "text" }) | (FieldCheck & { readonly kind: "duration" })

export interface VisualFrame {
  readonly input: { readonly kind: "inspect" } | { readonly kind: "click" | "copy" | "refreshSettings"; readonly target: Target }
    | { readonly kind: "clickPoint"; readonly point: readonly [number, number]; readonly label: string }
  readonly checks: readonly [Check, ...Check[]]
}

export interface VisualStep {
  readonly stage?: Stage
  readonly frames: readonly VisualFrame[]
}

export interface VisualCase {
  readonly driver: "visual"
  readonly situation: SituationId
  readonly stage?: Stage
  readonly steps: readonly VisualStep[]
}
