import type { ThreadLine } from "./thread"

export interface RunFailure {
  readonly reason: string | null
  readonly details: string
}

const isTaskQueueRecord = (task: string, line: string): boolean => {
  const prefix = `queued ${task} as pueue task `
  return line.startsWith(prefix) && /^\d+ in group \S+$/.test(line.slice(prefix.length))
}

export const runFailure = (task: string, text: string): RunFailure => {
  const [first, ...rest] = text.split(/\r?\n/)
  const header = /^the run on .+? died:[ \t]*(.*)$/.exec(first)
  return {
    reason: header?.[1].trim() || null,
    details: (header === null ? [first, ...rest] : rest)
      .filter(line => !isTaskQueueRecord(task, line.trim())).join("\n").trim()
  }
}

export const threadRunFailure = (task: string, line: ThreadLine): RunFailure | null => {
  const key = `${task.replace(/[^A-Za-z0-9_-]/g, "_")}.run-died`
  if (line.who !== "beat" || line.kind !== "question" || line.id === null) return null
  return line.id === key || line.id.startsWith(`${key}.`) ? runFailure(task, line.text) : null
}
