import type { MachineText } from "./machine-text"
import type { BoardTask } from "./board"

export interface Answer {
  readonly words: string
  readonly at: string
}

export interface Asked {
  readonly id: string
  readonly text: string
  readonly asked: string | null
  readonly answer: Answer | null
}

export interface TaskHold {
  readonly who: "beat" | "user"
  readonly reason: string
  readonly until: string | null
  readonly at: string | null
  readonly questions: ReadonlyArray<Asked>
  readonly answer: Answer | null
}

export interface TaskParked {
  readonly branch: string
  readonly questions: ReadonlyArray<Asked>
  readonly waitsForReviewer: string | null
}

export type TaskState =
  | { readonly status: "new" }
  | { readonly status: "taken"; readonly account: string | null }
  | { readonly status: "started"; readonly account: string; readonly started: string }
  | {
    readonly status: "closed"
    readonly account: string | null
    readonly started: string | null
    readonly outcome: string
    readonly pr: string | null
    readonly report: string | null
    readonly closedAt: string
  }

export interface TaskDetail {
  readonly id: string
  readonly title: string
  readonly kind: BoardTask["kind"]
  readonly body: string
  readonly created: string
  readonly priority: number | null
  readonly parent: string | null
  readonly dependsOn: ReadonlyArray<string>
  readonly prState: BoardTask["prState"]
  readonly hold: TaskHold | null
  readonly parked: TaskParked | null
  readonly state: TaskState
}

export interface TaskRun {
  readonly id: string
  readonly branch: string
  readonly machine: string | null
}

const empty = "—"

const taskBranches = (task: string): ReadonlyArray<string> => [`orc/${task}`, `orc/${task}-parent`]

export const runsOfTask = (runs: ReadonlyArray<TaskRun>, task: string): ReadonlyArray<TaskRun> =>
  runs.filter((run) => taskBranches(task).includes(run.branch)).sort((a, b) => b.id.localeCompare(a.id))

export const runToOpen = (runs: ReadonlyArray<TaskRun>, local: ReadonlySet<string>): string | null =>
  runs.find((run) => local.has(run.id))?.id ?? null

const twoDigits = (value: number): string => value.toString().padStart(2, "0")

export const shortTime = (iso: string): string => {
  if (!/^\d{4}-\d{2}-\d{2}T/.test(iso)) return iso
  const time = new Date(iso)
  if (Number.isNaN(time.getTime())) return iso
  return `${time.getFullYear()}-${twoDigits(time.getMonth() + 1)}-${twoDigits(time.getDate())} ${twoDigits(time.getHours())}:${twoDigits(time.getMinutes())}`
}

export const descriptionOf = (body: string): string => {
  const lines = body.split("\n")
  const title = lines.findIndex((line) => line.trim() !== "")
  if (title === -1) return ""
  return lines.slice(title + 1).join("\n").trim()
}

const infoLabels = ["Account", "Run", "Branch", "Waits for reviewer", "PR", "Depends on", "Created", "Started", "Closed", "Priority", "Assets"] as const
type InfoLabel = typeof infoLabels[number]

type TextInfoRow<Label extends InfoLabel> = Label extends unknown ? { readonly label: Label; readonly value: string } : never

export type InfoRow =
  | { readonly label: "Run"; readonly value: MachineText | string }
  | TextInfoRow<Exclude<InfoLabel, "Run">>

const accountOf = (state: TaskState): string | null => state.status === "new" ? null : state.account

const startedOf = (state: TaskState): string | null =>
  state.status === "started" || state.status === "closed" ? state.started : null

const runValue = (runs: ReadonlyArray<TaskRun>): MachineText | string => {
  const latest = runs.at(0)
  if (latest === undefined) return empty
  const suffix = runs.length === 1 ? "" : ` (${runs.length - 1} earlier)`
  return latest.machine === null ? latest.id + suffix : { prefix: `${latest.id} on`, machine: latest.machine, suffix }
}

export const mergeablePr = (task: TaskDetail | undefined): string | null =>
  task?.state.status === "closed" && (task.prState === "open" || task.prState === null) ? task.state.pr : null

const prValue = (task: TaskDetail): string | null => {
  const pr = task.state.status === "closed" ? task.state.pr : null
  if (pr === null) return null
  return task.prState === null ? pr : `${pr} (${task.prState})`
}

const infoValue = (task: TaskDetail, runs: ReadonlyArray<TaskRun>, label: Exclude<InfoLabel, "Run">): string | null => {
  switch (label) {
    case "Account": return accountOf(task.state)
    case "Branch": return runs.at(0)?.branch ?? task.parked?.branch ?? null
    case "Waits for reviewer": return task.state.status === "new" ? task.parked?.waitsForReviewer ?? null : null
    case "PR": return prValue(task)
    case "Depends on": return task.dependsOn.length === 0 ? null : task.dependsOn.join(", ")
    case "Created": return shortTime(task.created)
    case "Started": {
      const started = startedOf(task.state)
      return started === null ? null : shortTime(started)
    }
    case "Closed": return task.state.status === "closed" ? `${shortTime(task.state.closedAt)} · ${task.state.outcome}` : null
    case "Priority": return task.priority === null ? null : `P${task.priority}`
    case "Assets": return task.state.status === "closed" ? task.state.report : null
  }
}

export const infoRows = (task: TaskDetail, runs: ReadonlyArray<TaskRun>): ReadonlyArray<InfoRow> =>
  infoLabels.map((label): InfoRow => {
    if (label === "Run") return { label, value: runValue(runs) }
    const value = infoValue(task, runs, label)
    return { label, value: value === null || value === "" ? empty : value }
  })

export type AnswerTarget = { readonly kind: "question"; readonly id: string } | { readonly kind: "hold" }

export const answerArgv = (task: string, target: AnswerTarget, text: string): ReadonlyArray<string> | null => {
  const words = text.trim()
  if (words === "") return null
  const said = target.kind === "question" ? `${target.id}=${words}` : words
  return ["backlog", "answer", task, ...(said.startsWith("-") ? ["--"] : []), said]
}

export const mergeArgv = (task: string): ReadonlyArray<string> => ["merge", task, "--basis", "owner-word"]
