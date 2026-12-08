import type { SituationId, Stage } from "../manifest"

export const countRegions = {
  boardPlannedCount: [395, 118, 417, 142],
  boardBacklogCount: [135, 118, 157, 142],
  boardAwaitingCount: [648, 118, 674, 142],
  boardRunningCount: [915, 118, 937, 142],
  boardDoneCount: [1075, 118, 1097, 142],
  waitingCount: [314, 151, 343, 169]
} as const

export const lineRegions = {
  ...countRegions,
  threadClose: [461, 396, 587, 414],
  inboxClose: [239, 359, 363, 377],
  recommendationLabel: [408, 379, 500, 394],
  inboxSend: [1094, 495, 1182, 514],
  runsRetry: [275, 242, 331, 270],
  recordedChoice: [483, 350, 590, 369],
  checksLog: [378, 270, 610, 292],
  quotaWarning: [21, 272, 700, 291],
  boardReadStatus: [10, 79, 165, 101],
  boardAwaitingHeader: [447, 118, 542, 142],
  boardFoldedAwaitingHeader: [347, 118, 442, 142],
  boardPlannedHeader: [190, 118, 256, 142],
  boardRunningHeader: [712, 118, 779, 142],
  boardDoneHeader: [972, 118, 1018, 142],
  boardTaskMissing: [949, 74, 1310, 105],
  boardTaskTitle: [951, 99, 1210, 125],
  boardTaskTabs: [947, 136, 1186, 167],
  boardTaskId: [951, 75, 1017, 98],
  boardHoldStatus: [991, 212, 1115, 238],
  boardThreadEmpty: [950, 184, 1154, 209],
  boardDescription: [951, 185, 1190, 213],
  inboxWaiting: [191, 147, 332, 173],
  inboxQuestion: [200, 221, 487, 250],
  recommendedChoice: [236, 376, 401, 397],
  springContextEnd: [203, 343, 494, 364],
  emptyDecisions: [193, 217, 350, 243],
  firstQuestion: [204, 224, 415, 246],
  secondQuestion: [204, 535, 415, 558],
  updateDetails: [204, 478, 870, 499],
  settingsReadStatus: [202, 79, 408, 101],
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
  firstRunGroup: [9, 122, 119, 143],
  projectSelection: [179, 76, 278, 103],
  gardenChoice: [115, 145, 169, 161],
  allRunsChoice: [114, 200, 182, 219],
  reportTab: [528, 169, 583, 187],
  changesFileTotal: [1016, 75, 1062, 98],
  changesAddedTotal: [1322, 75, 1364, 98],
  changesDeletedTotal: [1364, 75, 1396, 98],
  changesFirstAddedLine: [950, 440, 1250, 459]
} as const

export const regions = {
  ...lineRegions,
  runs: [5, 120, 359, 420],
  runList: [5, 115, 359, 900],
  report: [374, 205, 1050, 340],
  changesFiles: [967, 108, 1270, 398],
  changesDiff: [950, 309, 1260, 600],
  emptyRows: [5, 225, 359, 900],
  runHeader: [375, 70, 1380, 161],
  thread: [375, 200, 1392, 888],
  inbox: [180, 64, 1220, 888],
  inboxView: [0, 64, 1400, 888],
  view: [0, 64, 1400, 898],
  shortcuts: [511, 290, 889, 610],
  chatHeader: [0, 64, 700, 96],
  boardLanes: [0, 109, 1400, 898],
  boardPlanned: [168, 160, 411, 341],
  boardAwaiting: [428, 160, 671, 248],
  boardRunning: [688, 160, 931, 248],
  boardDone: [948, 160, 1191, 248],
  boardThread: [951, 174, 1392, 889],
  inboxBadge: [1311, 29, 1327, 42],
  settingsSidebar: [4, 65, 185, 150],
  settingsFileList: [196, 105, 1400, 898],
  configRow: [214, 168, 950, 191],
  dispatchRow: [214, 257, 950, 282],
  projectsRow: [214, 346, 950, 371],
  waitRow: [214, 435, 950, 461],
  waitGroups: [211, 149, 962, 430]
} as const

export type Region = keyof typeof regions
type Target = readonly [region: Region, label: string]
export type Bounds = readonly [number, number, number, number]

interface FieldCheck {
  readonly element: string
  readonly bounds: Bounds
  readonly expected: string
}

export type Check =
  | (FieldCheck & { readonly kind: "text" })
  | (FieldCheck & { readonly kind: "duration" })
  | (FieldCheck & { readonly kind: "keys" })
  | { readonly kind: "contains" | "omits" | "once" | "clipboard"; readonly target: Target }
  | { readonly kind: "equals"; readonly element: string; readonly target: Target }
  | { readonly kind: "beside" | "larger" | "below"; readonly target: Target; readonly neighbor: Target }
  | { readonly kind: "blank"; readonly region: Region; readonly element: string }
  | { readonly kind: "radio" | "button"; readonly target: Target; readonly active: boolean }
  | { readonly kind: "badge"; readonly text: "1" | "9+" | null }

export interface VisualFrame {
  readonly input: { readonly kind: "inspect" } | { readonly kind: "click" | "copy" | "refreshSettings"; readonly target: Target }
    | { readonly kind: "clickPoint"; readonly point: readonly [number, number]; readonly label: string }
    | { readonly kind: "key"; readonly chord: string }
    | { readonly kind: "typeKeys"; readonly text: string; readonly enter: boolean }
    | { readonly kind: "type"; readonly point: readonly [number, number]; readonly label: string; readonly text: string }
    | { readonly kind: "clear"; readonly point: readonly [number, number]; readonly label: string }
  readonly checks: readonly [Check, ...Check[]]
  readonly phase?: number
  readonly withinMs?: number
  readonly dialogOpen?: true
}

type Nonempty<T> = readonly [T, ...T[]]
type VisualSteps = Nonempty<Nonempty<VisualFrame>>

interface VisualRun {
  readonly stage: Stage
  readonly landing: "chat" | "inbox"
  readonly steps: VisualSteps
}

export interface VisualCase {
  readonly driver: "visual"
  readonly situation: SituationId
  readonly chat?: "new" | "saved"
  readonly runs: readonly [VisualRun]
    | readonly [VisualRun & { readonly stage: "before" }, VisualRun & { readonly stage: "after" }]
    | readonly [VisualRun & { readonly stage: "after" }, VisualRun & { readonly stage: "before" }]
}

export const visual = (situation: SituationId, steps: VisualSteps, stage: Stage = "after", landing: VisualRun["landing"] = "chat"): VisualCase =>
  ({ driver: "visual", situation, runs: [{ stage, steps, landing }] })

export const beforeAndAfter = (situation: SituationId, before: VisualSteps, after: VisualSteps): VisualCase =>
  ({ driver: "visual", situation, runs: [{ stage: "before", steps: before, landing: "chat" }, { stage: "after", steps: after, landing: "chat" }] })

export const afterAndBefore = (situation: SituationId, after: VisualSteps, before: VisualSteps): VisualCase =>
  ({ driver: "visual", situation, runs: [{ stage: "after", steps: after, landing: "chat" }, { stage: "before", steps: before, landing: "chat" }] })

export const equals = (region: Region, element: string, label: string): Check => ({ kind: "equals", element, target: [region, label] })
export const contains = (region: Region, label: string): Check => ({ kind: "contains", target: [region, label] })
export const once = (region: Region, label: string): Check => ({ kind: "once", target: [region, label] })
export const omits = (region: Region, label: string): Check => ({ kind: "omits", target: [region, label] })
export const click = (target: Target, first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "click", target }, checks: [first, ...rest] }]
export const clickPoint = (point: readonly [number, number], label: string, first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "clickPoint", point, label }, checks: [first, ...rest] }]
export const press = (chord: string, first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "key", chord }, checks: [first, ...rest] }]
export const typeText = (text: string, enter: boolean, first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "typeKeys", text, enter }, checks: [first, ...rest] }]
export const withChat = (chat: "new" | "saved", selected: VisualCase): VisualCase => ({ ...selected, chat })
export const withDialogOpen = ([frame]: readonly [VisualFrame]): readonly [VisualFrame] => [{ ...frame, dialogOpen: true }]
export const inspect = (first: Check, ...rest: Check[]): readonly [VisualFrame] =>
  [{ input: { kind: "inspect" }, checks: [first, ...rest] }]
export const within = (withinMs: number, [frame]: readonly [VisualFrame]): readonly [VisualFrame] =>
  [{ ...frame, withinMs }]
export const inPhase = (phase: number, withinMs: number, [frame]: readonly [VisualFrame]): readonly [VisualFrame] =>
  [{ ...frame, phase, withinMs }]
