import type { SituationId, Stage } from "../manifest"

export const lineRegions = {
  threadClose: [461, 396, 587, 414],
  inboxClose: [239, 359, 363, 377],
  recommendationLabel: [408, 379, 500, 394],
  inboxSend: [1094, 495, 1182, 514],
  recordedChoice: [483, 350, 590, 369],
  quotaWarning: [21, 272, 700, 291]
} as const

export const regions = {
  ...lineRegions,
  runs: [5, 120, 359, 420],
  failedRun: [46, 194, 274, 225],
  runHeader: [375, 70, 1380, 161],
  thread: [375, 200, 1392, 888],
  inbox: [180, 64, 1220, 888]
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
  readonly input: { readonly kind: "inspect" } | { readonly kind: "click" | "copy"; readonly target: Target }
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
