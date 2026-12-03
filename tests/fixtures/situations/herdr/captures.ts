import { situations, type SituationId } from "../manifest"

export const themes = ["graphite", "paper"] as const
export type Theme = typeof themes[number]

export type Landing =
  | { readonly view: "orc-settings" }
  | { readonly view: "orc-inbox" }
  | { readonly view: "orc-board"; readonly task: string; readonly tab: "thread" }
  | { readonly view: "orc-agents"; readonly run: string; readonly task: string; readonly tab: "thread" }

export const landings = {
  "run-died": { view: "orc-inbox" },
  "thread-late": { view: "orc-agents", run: situations["thread-late"].run, task: situations["thread-late"].task, tab: "thread" },
  "task-held": { view: "orc-board", task: situations["task-held"].task, tab: "thread" },
  "update-failed": { view: "orc-inbox" },
  "decider-escalated": { view: "orc-inbox" }
} as const satisfies Readonly<Record<SituationId, Landing>>
