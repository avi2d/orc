export const severity = [
  { orc: "error", "direct-PR": "blocker" },
  { orc: "warning", "direct-PR": "major" },
  { orc: "info", "direct-PR": "minor" }
] as const

export const askUser = {
  action: "ask-user"
} as const

export const modes = ["orc", "direct-PR"] as const
export type Mode = typeof modes[number]
