type Quota = "normal" | "near-limit" | "exhausted" | "unreadable" | "empty"
type Machines = "online" | "offline" | "empty"

export type ResourceCase =
  | { readonly quota: Quota; readonly machines: Machines }
  | { readonly reports: "pending" | "command-failed"; readonly cached: boolean }
  | { readonly reports: "source-failed" | "invalid" }

export const resourceSituations = (clock: string) => {
  const choice = (title: string, before: ResourceCase, after: ResourceCase) => ({
    title, clock, focus: "before" as const, resources: { before, after }
  })
  return {
    "resources-quota": choice("Quota below pace and near the limit",
      { quota: "normal", machines: "online" }, { quota: "near-limit", machines: "online" }),
    "resources-account": choice("An exhausted quota and unreadable accounts",
      { quota: "exhausted", machines: "online" }, { quota: "unreadable", machines: "online" }),
    "resources-machines": choice("An offline machine and an empty inventory",
      { quota: "normal", machines: "offline" }, { quota: "empty", machines: "empty" }),
    "resources-read": choice("A pending and a failed first read",
      { reports: "pending", cached: false }, { reports: "command-failed", cached: false }),
    "resources-refresh": choice("A pending and a failed refresh of saved readings",
      { reports: "pending", cached: true }, { reports: "command-failed", cached: true }),
    "resources-report": choice("Reports with source failures or invalid documents",
      { reports: "source-failed" }, { reports: "invalid" })
  }
}
