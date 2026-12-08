export const severity = [
  { orc: "error", "direct-PR": "blocker", firstOrcFix: true, laterOrcFix: true, startsOrcFixRound: true },
  { orc: "warning", "direct-PR": "major", firstOrcFix: true, laterOrcFix: false, startsOrcFixRound: true },
  { orc: "info", "direct-PR": "minor", firstOrcFix: true, laterOrcFix: false, startsOrcFixRound: false }
] as const

export const askUser = {
  action: "ask-user",
  orc: { firstOrcFix: false, laterOrcFix: false, startsOrcFixRound: false, findingSection: "Findings that need a person" },
  "direct-PR": { findingSection: "Open review findings" }
} as const

export const modes = ["orc", "direct-PR"] as const
export type Mode = typeof modes[number]
