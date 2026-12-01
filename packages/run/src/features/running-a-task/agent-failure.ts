import { Effect } from "effect"
import { finalReplyError, type AgentFile, type PiEnd } from "../../entities/agent/index"
import { providerOfModel } from "../../shared/config/index"
import { type AgentFailureCause, agentFailureReason, providerProblem } from "../../shared/lib/index"
import type { HistoryRun } from "./run-record"

export type RunAccount = Pick<HistoryRun, "account" | "agent">

const reasonFor = (run: RunAccount, agent: Pick<AgentFile, "model">, step: string, cause: AgentFailureCause): string => {
  const provider = providerOfModel(agent.model)
  const account = provider === providerOfModel(run.agent.model) ? run.account : undefined
  return agentFailureReason(step, provider, account, cause)
}

const exitCause = (end: PiEnd, jsonl: string | null): AgentFailureCause | null => {
  if (end.kind !== "exited") return null
  const error = jsonl === null ? null : finalReplyError(jsonl)
  const problem = (error === null ? null : providerProblem(error)) ?? end.providerProblem
  if (problem !== undefined) return { kind: problem }
  if (error !== null) return { kind: "error", detail: error }
  return end.exitCode === 0 ? null : { kind: "exit", code: end.exitCode }
}

export const agentExitFailure = (run: RunAccount, agent: Pick<AgentFile, "model">, step: string, end: PiEnd, jsonl: string | null): string | null => {
  const cause = exitCause(end, jsonl)
  return cause === null ? null : reasonFor(run, agent, step, cause)
}

export const agentProviderFailure = (run: RunAccount, agent: Pick<AgentFile, "model">, step: string, end: PiEnd, jsonl: string | null): string | null => {
  const cause = exitCause(end, jsonl)
  return cause === null || cause.kind === "error" || cause.kind === "exit" ? null : reasonFor(run, agent, step, cause)
}

export const readAgentSession = (run: Pick<HistoryRun, "fs">, sessionFile: string | null): Effect.Effect<string | null> =>
  sessionFile === null
    ? Effect.succeed(null)
    : run.fs.readFileString(sessionFile).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(null)))
