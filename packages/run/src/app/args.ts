import { answerValueFlags } from "./dispatch-args-answer"
import { type DispatchArgs, parseDispatchArgs } from "./dispatch-args"
import { parseRunArgs, type RunAgentArgs } from "../features/running-a-task/index"
import { type LoginArgs, parseLoginArgs } from "./login-args"
import { type SettingsArgs, parseSettingsArgs } from "./settings-cli"
export type OrcArgs =
  | { readonly kind: "PrintVersion" }
  | { readonly kind: "ShowVersion" }
  | { readonly kind: "ListMachines" }
  | { readonly kind: "Quota"; readonly json: boolean }
  | { readonly kind: "PrintHelp"; readonly words: ReadonlyArray<string> }
  | { readonly kind: "NoCommand" }
  | { readonly kind: "ListRuns"; readonly json: boolean; readonly local: boolean; readonly limit?: number; readonly after?: string }
  | { readonly kind: "CleanupRuns"; readonly apply: boolean }
  | { readonly kind: "ListRefusals"; readonly json: boolean }
  | { readonly kind: "ListMetrics"; readonly json: boolean }
  | { readonly kind: "ShowRun"; readonly id: string; readonly json: boolean }
  | { readonly kind: "ShowStepLog"; readonly runId: string; readonly stepId: number }
  | { readonly kind: "ScoreStep"; readonly runId: string; readonly step: string; readonly score: number; readonly note: string }
  | RunAgentArgs
  | { readonly kind: "Dispatch"; readonly args: Exclude<DispatchArgs, { readonly kind: "UsageError" }> }
  | { readonly kind: "Chat"; readonly sessionFile: string | null }
  | { readonly kind: "InstallApp" }
  | SettingsArgs
  | LoginArgs
  | { readonly kind: "Update"; readonly json: boolean }
  | { readonly kind: "UsageError"; readonly detail: string }
const parseShowArgs = (rest: readonly string[]): OrcArgs => {
  if (rest.length === 0) {
    return { kind: "UsageError", detail: "orc show takes a run id" }
  }
  const [id, ...flags] = rest
  if (flags.length === 0) {
    return { kind: "ShowRun", id, json: false }
  }
  const [flag, ...extra] = flags
  if (flag !== "--json") {
    return { kind: "UsageError", detail: `unexpected argument: ${flag}` }
  }
  if (extra.length > 0) {
    return { kind: "UsageError", detail: `unexpected argument: ${extra[0]}` }
  }
  return { kind: "ShowRun", id, json: true }
}
const parseLogArgs = (rest: readonly string[]): OrcArgs => {
  if (rest.length !== 2) {
    return { kind: "UsageError", detail: "orc log takes a run id and a step id from orc show --json" }
  }
  const [runId, stepText] = rest
  if (!/^[1-9][0-9]*$/.test(stepText)) {
    return { kind: "UsageError", detail: `orc log takes a step id from orc show --json, got "${stepText}"` }
  }
  return { kind: "ShowStepLog", runId, stepId: Number(stepText) }
}
const parseScoreArgs = (rest: readonly string[]): OrcArgs => {
  if (rest.length < 3) {
    return { kind: "UsageError", detail: "orc score takes a run id, a step name, a score from 1 to 5 and an optional note" }
  }
  if (rest.length > 4) {
    return { kind: "UsageError", detail: `unexpected argument for orc score: ${rest[4]}` }
  }
  const runId = rest[0]
  const step = rest[1]
  const scoreText = rest[2]
  if (!/^[1-5]$/.test(scoreText)) {
    return { kind: "UsageError", detail: `orc score takes a score from 1 to 5, got "${scoreText}"` }
  }
  const note = rest.length === 4 ? rest[3] : ""
  return { kind: "ScoreStep", runId, step, score: Number(scoreText), note }
}

const parseJsonListArgs = (rest: readonly string[], kind: "ListRefusals" | "ListMetrics" | "Quota" | "Update"): OrcArgs => {
  if (rest.length === 0) {
    return { kind, json: false }
  }
  const [flag, ...extra] = rest
  if (flag !== "--json") {
    return { kind: "UsageError", detail: `unexpected argument: ${flag}` }
  }
  if (extra.length > 0) {
    return { kind: "UsageError", detail: `unexpected argument: ${extra[0]}` }
  }
  return { kind, json: true }
}
const parseCleanupArgs = (rest: readonly string[]): OrcArgs => {
  if (rest.length === 0) return { kind: "CleanupRuns", apply: false }
  if (rest.length === 1 && rest[0] === "--apply") return { kind: "CleanupRuns", apply: true }
  return { kind: "UsageError", detail: "orc runs cleanup takes only --apply" }
}

const parseRunsArgs = (rest: readonly string[]): OrcArgs => {
  if (rest[0] === "cleanup") return parseCleanupArgs(rest.slice(1))
  if (rest.length === 0) {
    return { kind: "ListRuns", json: false, local: false }
  }
  const [flag, ...extra] = rest
  if (flag !== "--json") {
    return { kind: "UsageError", detail: `unexpected argument: ${flag}` }
  }
  if (extra.length === 0) {
    return { kind: "ListRuns", json: true, local: false }
  }
  if (extra[0] === "--local") return parseLocalRunsArgs(extra.slice(1))
  return { kind: "UsageError", detail: `unexpected argument: ${extra[0]}` }
}
const parseLocalRunsArgs = (rest: readonly string[]): OrcArgs => {
  if (rest.length === 0) return { kind: "ListRuns", json: true, local: true }
  if (rest[0] !== "--limit") return { kind: "UsageError", detail: `unexpected argument: ${rest[0]}` }
  const limit = /^[1-9][0-9]*$/.test(rest[1] ?? "") ? Number(rest[1]) : 0
  if (limit < 1 || limit > 1000) return { kind: "UsageError", detail: "--limit takes a count from 1 to 1000" }
  if (rest.length === 2) return { kind: "ListRuns", json: true, local: true, limit }
  if (rest[2] !== "--after") return { kind: "UsageError", detail: `unexpected argument: ${rest[2]}` }
  const after = rest[3] ?? ""
  if (after === "") return { kind: "UsageError", detail: "--after takes a run id" }
  if (rest.length > 4) return { kind: "UsageError", detail: `unexpected argument: ${rest[4]}` }
  return { kind: "ListRuns", json: true, local: true, limit, after }
}
const parseVersionArgs = (rest: readonly string[]): OrcArgs => {
  if (rest[0] !== "--json") {
    return rest.length === 0 ? { kind: "UsageError", detail: "orc version takes --json" } : { kind: "UsageError", detail: `unexpected argument: ${rest[0]}` }
  }
  if (rest.length === 1) {
    return { kind: "ShowVersion" }
  }
  if (rest.length === 2 && rest[1] === "--local") {
    return { kind: "ShowVersion" }
  }
  return { kind: "UsageError", detail: `unexpected argument: ${rest[1] === "--local" ? rest[2] : rest[1]}` }
}
const parseMachinesArgs = (rest: readonly string[]): OrcArgs => {
  if (rest.length === 1 && rest[0] === "--json") {
    return { kind: "ListMachines" }
  }
  return rest.length === 0 ? { kind: "UsageError", detail: "orc machines takes --json" } : { kind: "UsageError", detail: `unexpected argument: ${rest[0] === "--json" ? rest[1] : rest[0]}` }
}
const helpFlags = new Set(["--help", "-h"])
const holdValueFlags = new Set(["--reason", "--until"])
const scanWords = (rest: readonly string[]): readonly string[] => {
  if (rest[0] === "hold") {
    return rest.filter((_word, index) => index < 1 || !holdValueFlags.has(rest[index - 1] ?? ""))
  }
  if (rest[0] === "answer") {
    return rest.filter((_word, index) => index < 2 || !answerValueFlags.has(rest[index - 1] ?? ""))
  }
  return rest
}
// Words after "--" are a command orc passes on, so a --help there is that command's.
const asksForHelp = (rest: readonly string[]): boolean => {
  const words = scanWords(rest)
  const end = words.indexOf("--")
  return (end === -1 ? words : words.slice(0, end)).some((word) => helpFlags.has(word))
}
const toDispatch = (command: Parameters<typeof parseDispatchArgs>[0], rest: readonly string[]): OrcArgs => {
  const dispatch = parseDispatchArgs(command, rest)
  return dispatch.kind === "UsageError" ? dispatch : { kind: "Dispatch", args: dispatch }
}

export type AppWord = "install" | "settings"

const parseAppArgs = (rest: readonly string[]): OrcArgs => {
  const [word, ...args] = rest
  if (word === "settings") return parseSettingsArgs(args)
  if (word === "install" && args.length === 0) return { kind: "InstallApp" }
  return { kind: "UsageError", detail: "orc app takes install or settings" }
}
const parseChatArgs = (rest: readonly string[]): OrcArgs => {
  if (rest.length === 0) {
    return { kind: "Chat", sessionFile: null }
  }
  const [flag, file = "", ...extra] = rest
  if (flag !== "--session") {
    return { kind: "UsageError", detail: `orc chat takes only --session <file>: ${flag}` }
  }
  if (file === "" || file.startsWith("--") || extra.length > 0) {
    return { kind: "UsageError", detail: "orc chat takes --session once, with a session file path" }
  }
  return { kind: "Chat", sessionFile: file }
}

const topLevelParsers = {
  run: parseRunArgs,
  runs: parseRunsArgs,
  show: parseShowArgs,
  log: parseLogArgs,
  score: parseScoreArgs,
  refusals: (rest: readonly string[]): OrcArgs => parseJsonListArgs(rest, "ListRefusals"),
  metrics: (rest: readonly string[]): OrcArgs => parseJsonListArgs(rest, "ListMetrics"),
  chat: parseChatArgs,
  app: parseAppArgs,
  login: parseLoginArgs,
  update: (rest: readonly string[]): OrcArgs => parseJsonListArgs(rest, "Update"),
  backlog: (rest: readonly string[]): OrcArgs => toDispatch("backlog", rest),
  attention: (rest: readonly string[]): OrcArgs => toDispatch("attention", rest),
  beat: (rest: readonly string[]): OrcArgs => toDispatch("beat", rest),
  quota: (rest: readonly string[]): OrcArgs => parseJsonListArgs(rest, "Quota"),
  runner: (rest: readonly string[]): OrcArgs => toDispatch("runner", rest),
  merge: (rest: readonly string[]): OrcArgs => toDispatch("merge", rest),
  heavy: (rest: readonly string[]): OrcArgs => toDispatch("heavy", rest),
  version: parseVersionArgs,
  machines: parseMachinesArgs
} satisfies Record<string, (rest: readonly string[]) => OrcArgs>

export type CommandWord = keyof typeof topLevelParsers
export const isCommandWord = (word: string): word is CommandWord => Object.hasOwn(topLevelParsers, word)
export const commandWords: ReadonlyArray<CommandWord> = Object.keys(topLevelParsers).filter(isCommandWord)

const parseFlagArgs = (first: string, rest: readonly string[]): OrcArgs => {
  if (!first.startsWith("-")) {
    return { kind: "UsageError", detail: `unknown command: ${first}` }
  }
  if (rest.length > 0) {
    return { kind: "UsageError", detail: `unexpected argument: ${rest[0]}` }
  }
  switch (first) {
    case "--version": {
      return { kind: "PrintVersion" }
    }
    case "--help":
    case "-h": {
      return { kind: "PrintHelp", words: [] }
    }
    default: {
      return { kind: "UsageError", detail: `unknown flag: ${first}` }
    }
  }
}
const parseWords = (args: readonly string[]): OrcArgs => {
  if (args.length === 0) {
    return { kind: "NoCommand" }
  }
  const [first = "", ...rest] = args
  return isCommandWord(first) ? topLevelParsers[first](rest) : parseFlagArgs(first, rest)
}
export const parseArgs = (args: readonly string[]): OrcArgs =>
  isCommandWord(args[0] ?? "") && asksForHelp(args.slice(1)) ? { kind: "PrintHelp", words: args.slice(0, args.findIndex((word) => helpFlags.has(word))) } : parseWords(args)
