import { Schema } from "effect"

export const AgentSignIn = Schema.Struct({ provider: Schema.String, account: Schema.NullOr(Schema.String) })
export type AgentSignIn = typeof AgentSignIn.Type

const agentFailurePrefix = "Agent failed in "
const signInAgain = "Sign in again"

export const isAgentFailureReason = (reason: string): boolean => reason.startsWith(agentFailurePrefix)

export const needsAgentSignIn = (reason: string): boolean =>
  isAgentFailureReason(reason) && reason.split("\n").some((line) => line.startsWith(signInAgain + " to "))

export type ProviderProblem = "login-expired" | "not-signed-in" | "quota"

export const providerProblem = (message: string): ProviderProblem | null => {
  if (/this login reached its time limit and cannot be renewed|\b(?:login|session|(?:access |oauth )?token) (?:has )?expired\b/i.test(message)) return "login-expired"
  if (/\bnot logged in\b|\bnot signed in\b|please (?:run \/login|log in|sign in)\b|no (?:api key|credentials) found/i.test(message)) return "not-signed-in"
  if (/\brate.?limit(?:ed| exceeded| reached| error)\b|\b(?:hit|reached|exceeded) (?:your |the )?(?:usage|rate) limit\b|\binsufficient.quota\b|\b(?:quota|usage limit) (?:is )?(?:exceeded|exhausted|reached)\b|\brate_limit_error\b/i.test(message)) return "quota"
  return null
}

export type AgentFailureCause = { readonly kind: ProviderProblem } | { readonly kind: "error"; readonly detail: string } | { readonly kind: "exit"; readonly code: number }

export const agentFailureReason = (step: string, provider: string, account: string | undefined, cause: AgentFailureCause): string => {
  const accountName = account === undefined ? `the local ${provider} account` : `the ${provider} account "${account}"`
  const intro = `${agentFailurePrefix}${step} with ${accountName}.`
  switch (cause.kind) {
    case "login-expired":
      return `${intro} The login expired.\n${signInAgain} to ${accountName} before rerunning.`
    case "not-signed-in":
      return `${intro} The account is not signed in.\n${signInAgain} to ${accountName} before rerunning.`
    case "quota":
      return `${intro} The provider rejected the request because of a usage or rate limit.`
    case "error":
      return `${intro} ${cause.detail.replace(/\s+/g, " ").trim()}`
    case "exit":
      return `${intro} Pi exited with code ${cause.code}.`
  }
}
