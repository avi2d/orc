import { Effect } from "effect"
import { finalReplyError, type AgentFile, type PiEnd } from "../../entities/agent/index"
import { providerOfModel } from "../../shared/config/index"
import { agentFailureReason, providerProblem } from "../../shared/lib/index"
import type { HistoryRun } from "./run-record"

type RunAccount = Pick<HistoryRun, "account" | "agent">

const reasonFor = (run: RunAccount, agent: Pick<AgentFile, "model">, step: string, cause: Parameters<typeof agentFailureReason>[3]): string => {
  const provider = providerOfModel(agent.model)
  const account = provider === providerOfModel(run.agent.model) ? run.account : undefined
  return agentFailureReason(step, provider, account, cause)
}

export const agentError = (run: RunAccount, agent: Pick<AgentFile, "model">, step: string, detail: string): string => {
  const problem = providerProblem(detail)
  return reasonFor(run, agent, step, problem === null ? { kind: "error", detail } : { kind: problem })
}

export const agentExitFailure = (run: RunAccount, agent: Pick<AgentFile, "model">, step: string, end: PiEnd, jsonl: string | null): string | null => {
  if (end.kind !== "exited") return null
  const error = jsonl === null ? null : finalReplyError(jsonl)
  const problem = (error === null ? null : providerProblem(error)) ?? end.providerProblem
  if (problem !== undefined) return reasonFor(run, agent, step, { kind: problem })
  if (error !== null) return reasonFor(run, agent, step, { kind: "error", detail: error })
  return end.exitCode === 0 ? null : reasonFor(run, agent, step, { kind: "exit", code: end.exitCode })
}

export const readAgentSession = (run: Pick<HistoryRun, "fs">, sessionFile: string | null) =>
  sessionFile === null
    ? Effect.succeed(null)
    : run.fs.readFileString(sessionFile).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(null)))
