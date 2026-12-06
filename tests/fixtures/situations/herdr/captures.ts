import { situations, type SituationId } from "../manifest"

export const themes = ["graphite", "paper"] as const
export type Theme = typeof themes[number]

export type Landing =
  | { readonly view: "orc-chat" | "orc-inbox" | "orc-resources" | "orc-settings" }
  | { readonly view: "orc-board"; readonly task?: never; readonly tab?: never }
  | { readonly view: "orc-board"; readonly task: string; readonly tab: "thread" }
  | { readonly view: "orc-agents"; readonly run?: never; readonly task?: never; readonly tab?: never }
  | { readonly view: "orc-agents"; readonly run: string; readonly task: string; readonly tab: "thread" }

const landingViews = {
  chat: { view: "orc-chat" },
  backlog: { view: "orc-board" },
  agents: { view: "orc-agents" },
  inbox: { view: "orc-inbox" },
  resources: { view: "orc-resources" },
  settings: { view: "orc-settings" }
} as const satisfies Readonly<Record<string, Landing>>

export const landingOptions = [...Object.keys(landingViews), "task", "run"]

export const captureLanding = (id: SituationId, option: string | undefined): Landing => {
  if (option === undefined) return landings[id]
  if (isLandingView(option)) return landingViews[option]
  const situation = situations[id]
  if (option === "task") {
    if (!("task" in situation)) throw new Error(`The ${id} fixture has no task to open.`)
    return { view: "orc-board", task: situation.task, tab: "thread" }
  }
  if (option === "run") {
    if (!("run" in situation)) throw new Error(`The ${id} fixture has no run to open.`)
    return { view: "orc-agents", task: situation.task, run: situation.run, tab: "thread" }
  }
  throw new Error(`Expected one of ${landingOptions.join(", ")}, got: ${option}`)
}

const isLandingView = (option: string): option is keyof typeof landingViews => Object.hasOwn(landingViews, option)

export const landings = {
  "agents-changes": { view: "orc-agents" },
  "agents-inventory": { view: "orc-agents" },
  "agents-empty": { view: "orc-agents" },
  "inbox-questions": { view: "orc-inbox" },
  "inbox-decision": { view: "orc-inbox" },
  "board-inventory": { view: "orc-board" },
  "run-died": { view: "orc-inbox" },
  "run-died-unknown": { view: "orc-inbox" },
  "reviewer-wait": { view: "orc-agents" },
  "thread-answered": { view: "orc-agents", run: situations["thread-answered"].run, task: situations["thread-answered"].task, tab: "thread" },
  "thread-late": { view: "orc-agents", run: situations["thread-late"].run, task: situations["thread-late"].task, tab: "thread" },
  "task-held": { view: "orc-board", task: situations["task-held"].task, tab: "thread" },
  "update-failed": { view: "orc-inbox" },
  "decider-escalated": { view: "orc-inbox" },
  "resources-quota": { view: "orc-resources" },
  "resources-account": { view: "orc-resources" },
  "resources-machines": { view: "orc-resources" },
  "resources-read": { view: "orc-resources" },
  "resources-refresh": { view: "orc-resources" },
  "resources-report": { view: "orc-resources" },
  "resources-missing": { view: "orc-resources" },
  "backlog-task-removed": { view: "orc-board" },
  "backlog-read": { view: "orc-board" },
  "backlog-refresh": { view: "orc-board" },
  "backlog-missing": { view: "orc-board" },
  "agents-read": { view: "orc-agents" },
  "agents-refresh": { view: "orc-agents" },
  "agents-missing": { view: "orc-agents" },
  "inbox-read": { view: "orc-inbox" },
  "inbox-refresh": { view: "orc-inbox" },
  "inbox-missing": { view: "orc-inbox" },
  "settings-read": { view: "orc-settings" },
  "settings-refresh": { view: "orc-settings" },
  "settings-missing": { view: "orc-settings" },
  "resources-peer": { view: "orc-resources" },
  "settings-waits": { view: "orc-settings" },
  "settings-dispatch": { view: "orc-settings" }
} as const satisfies Readonly<Record<SituationId, Landing>>
