export const runDeliveries = ["direct-PR", "orc"] as const
export type RunDelivery = typeof runDeliveries[number]

export const defaultDelivery = "orc" satisfies RunDelivery

export type DeliveryMode = RunDelivery | "direct-PR-for-internal"

export const isRunDelivery = (word: string): word is RunDelivery => runDeliveries.some((delivery) => delivery === word)

export const projectModeOf = (word: string): DeliveryMode | null => {
  switch (word) {
    case "no-mistakes":
      return defaultDelivery
    case "no-mistakes-prod-only":
      return "direct-PR-for-internal"
    default:
      return isRunDelivery(word) ? word : null
  }
}

export const unknownMode = (project: string, word: string): string =>
  "the project " + project + " names the mode " + word + ", which is not direct-PR or orc"

export const deliveryFor = (project: { readonly mode?: DeliveryMode }, internal: boolean): RunDelivery =>
  project.mode === "direct-PR" || (project.mode === "direct-PR-for-internal" && internal) ? "direct-PR" : defaultDelivery
