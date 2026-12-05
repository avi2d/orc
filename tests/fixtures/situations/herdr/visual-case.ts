import type { SituationId, Stage } from "../manifest"

export const countRegions = {
  boardPlannedCount: [395, 118, 417, 142],
  boardBacklogCount: [135, 118, 157, 142],
  boardAwaitingCount: [648, 118, 674, 142],
  boardRunningCount: [915, 118, 937, 142],
  boardDoneCount: [1075, 118, 1097, 142]
} as const

export const lineRegions = {
  ...countRegions,
  threadClose: [461, 396, 587, 414],
  inboxClose: [239, 359, 363, 377],
  recommendationLabel: [408, 379, 500, 394],
  inboxSend: [1094, 495, 1182, 514],
  recordedChoice: [483, 350, 590, 369],
  checksLog: [378, 270, 610, 292],
  boardAwaitingHeader: [447, 118, 542, 142],
  boardFoldedAwaitingHeader: [347, 118, 442, 142],
  boardPlannedHeader: [190, 118, 256, 142],
  boardRunningHeader: [712, 118, 779, 142],
  boardDoneHeader: [972, 118, 1018, 142],
  boardTaskTitle: [951, 99, 1210, 125],
  boardTaskTabs: [947, 136, 1186, 167],
  boardTaskId: [951, 75, 1017, 98],
  boardHoldStatus: [991, 212, 1115, 238],
  boardThreadEmpty: [950, 184, 1154, 209],
  boardDescription: [951, 185, 1190, 213],
  inboxWaiting: [191, 147, 332, 173],
  inboxQuestion: [200, 221, 487, 250]
} as const

export const regions = {
  ...lineRegions,
  runs: [5, 120, 359, 420],
  runHeader: [375, 70, 1380, 161],
  thread: [375, 200, 1392, 888],
  inbox: [180, 64, 1220, 888],
  boardPlanned: [168, 160, 411, 341],
  boardAwaiting: [428, 160, 671, 248],
  boardRunning: [688, 160, 931, 248],
  boardDone: [948, 160, 1191, 248],
  boardThread: [951, 174, 1392, 889]
} as const

export type Region = keyof typeof regions
type Target = readonly [region: Region, label: string]
type Check =
  | { readonly kind: "contains" | "omits" | "once" | "clipboard"; readonly target: Target }
  | { readonly kind: "equals"; readonly element: string; readonly target: Target }
  | { readonly kind: "beside"; readonly target: Target; readonly neighbor: Target }
  | { readonly kind: "radio" | "button"; readonly target: Target; readonly active: boolean }

export interface VisualFrame {
  readonly input: { readonly kind: "inspect" } | { readonly kind: "click" | "copy"; readonly target: Target }
    | { readonly kind: "clickPoint"; readonly point: readonly [number, number]; readonly label: string }
  readonly checks: readonly [Check, ...Check[]]
}

type Nonempty<T> = readonly [T, ...T[]]
type VisualSteps = Nonempty<Nonempty<VisualFrame>>

interface VisualRun {
  readonly stage: Stage
  readonly steps: VisualSteps
}

export interface VisualCase {
  readonly driver: "visual"
  readonly situation: SituationId
  readonly runs: readonly [VisualRun] | readonly [VisualRun & { readonly stage: "before" }, VisualRun & { readonly stage: "after" }]
}

export const visual = (situation: SituationId, steps: VisualSteps, stage: Stage = "after"): VisualCase =>
  ({ driver: "visual", situation, runs: [{ stage, steps }] })

export const beforeAndAfter = (situation: SituationId, before: VisualSteps, after: VisualSteps): VisualCase =>
  ({ driver: "visual", situation, runs: [{ stage: "before", steps: before }, { stage: "after", steps: after }] })

export const equals = (region: Region, element: string, label: string): Check => ({ kind: "equals", element, target: [region, label] })
export const contains = (region: Region, label: string): Check => ({ kind: "contains", target: [region, label] })
export const once = (region: Region, label: string): Check => ({ kind: "once", target: [region, label] })
export const omits = (region: Region, label: string): Check => ({ kind: "omits", target: [region, label] })
export const click = (target: Target, first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "click", target }, checks: [first, ...rest] }]
export const clickPoint = (point: readonly [number, number], label: string, first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "clickPoint", point, label }, checks: [first, ...rest] }]
export const inspect = (first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "inspect" }, checks: [first, ...rest] }]
