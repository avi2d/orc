import { Predicate } from "effect"
import { isTaskPriority } from "../entities/backlog/index"
import { defaultHeavyTools, resolveHeavy } from "../entities/heavy-queue/index"
import { authorReviewer, defaultDelivery, machinePriorityOrder, ownedBySweep, providerOf, throughFor, type DispatchConfig, type DispatchRouting, type OrcConfig, type Project, type Provider, type ReviewerName } from "../shared/config/index"
import { taskIdPattern } from "../shared/lib/index"
import type { BeatWaits } from "../widgets/beat/index"

const setting = <T>(value: T, configured: boolean) => ({
  value,
  source: configured ? "file" as const : "default" as const
})

const hasSetting = (source: unknown, ...keys: ReadonlyArray<string>): boolean => {
  let value = source
  for (const key of keys) {
    if (!Predicate.hasProperty(value, key) || !Object.hasOwn(value, key)) return false
    value = value[key]
  }
  return value !== undefined
}

const modelLabel = (model: string | undefined) => {
  if (model === undefined) return null
  return /^[A-Za-z0-9._-]+\/[A-Za-z0-9._:@+-]+(?:\/[A-Za-z0-9._:@+-]+)*$/.test(model)
    ? { kind: "model" as const, value: model }
    : { kind: "hidden" as const }
}

const reviewerLabel = (reviewer: ReviewerName) => reviewer === authorReviewer ? { kind: "author" as const } : modelLabel(reviewer)

const providerSummary = (provider: Provider) => {
  switch (provider.credential) {
    case "pi-login": {
      const proxy = provider.nono
      return {
        id: provider.id,
        credential: provider.credential,
        proxy: proxy === undefined ? null : {
          customHeader: proxy.injectHeader !== undefined,
          customFormat: proxy.credentialFormat !== undefined
        }
      }
    }
    case "token-file": {
      return { id: provider.id, credential: provider.credential, reference: "env" in provider.tokenFile ? "environment" : "file" }
    }
    case "package": {
      return {
        id: provider.id,
        credential: provider.credential,
        packageCount: provider.packages.length,
        environmentOverrides: Object.keys(provider.env ?? {}).length > 0
      }
    }
  }
}

const buildOrcSettings = (config: OrcConfig, source: unknown) => {
  const heavy = resolveHeavy(config.heavy)
  return {
    providers: config.providers.map(providerSummary),
    models: {
      implementer: modelLabel(config.models?.implementer),
      fixer: modelLabel(config.models?.fixer),
      orchestrator: modelLabel(config.models?.orchestrator),
      planner: modelLabel(config.models?.planner),
      decider: modelLabel(config.models?.decider)
    },
    reviewers: config.reviewers === undefined ? null : Object.entries(config.reviewers).map(([writer, plan]) => ({
      writer: writer === "default" ? { kind: "default" as const } : modelLabel(writer),
      otherFamily: plan.otherFamily.map(reviewerLabel),
      sameFamily: plan.sameFamily.map(reviewerLabel)
    })),
    review: { maxFixRounds: setting(config.review.maxFixRounds, hasSetting(source, "review", "maxFixRounds")) },
    heavy: {
      builtInCommands: defaultHeavyTools,
      customCommandCount: setting(heavy.commands.length, config.heavy?.commands !== undefined),
      customGroup: config.heavy?.group !== undefined,
      limit: setting(heavy.limit, config.heavy?.limit !== undefined),
      forwarded: heavy.through !== null
    },
    customUpdateCommand: config.update?.command !== undefined
  }
}

type Candidate = DispatchRouting["default"][number]

const candidateSummary = (candidate: Candidate) => {
  const models = typeof candidate === "string" ? { implementer: candidate } : candidate.models
  return {
    implementer: modelLabel(models.implementer),
    fixer: modelLabel(models.fixer),
    reviewer: modelLabel(models.reviewer),
    account: typeof candidate === "string" ? null : candidate.account ?? null
  }
}

const routingSummary = (routing: DispatchRouting | undefined) => routing === undefined ? null : {
  rules: routing.rules.map(({ when, candidates }) => ({ when, candidates: candidates.map(candidateSummary) })),
  default: routing.default.map(candidateSummary),
  tasks: Object.entries(routing.tasks ?? {}).map(([task, rule]) => ({
    task,
    category: rule.category ?? null,
    estimatedLines: rule.estimatedLines ?? null,
    model: rule.model === undefined ? null : candidateSummary(rule.model)
  }))
}

const buildDispatchSettings = ({ machines, quota, routing }: DispatchConfig, source: unknown) => ({
  machines: machines.toSorted(machinePriorityOrder).map((machine) => ({
    name: machine.name,
    priority: machine.priority ?? null,
    slots: machine.slots,
    pinnedOnly: setting(machine.pinnedOnly ?? false, machine.pinnedOnly !== undefined),
    loadLimit: machine.loadLimit ?? null,
    loadLimitSupported: ownedBySweep(machine),
    start: !ownedBySweep(machine) ? "custom" : throughFor(machine) === null ? "local-runner" : "forwarded-runner",
    renew: machine.renew !== undefined
  })),
  quota: {
    provider: quota.provider,
    floorPercent: setting(quota.floorPercent, hasSetting(source, "quota", "floorPercent")),
    accounts: quota.accounts.map((account) => ({
      name: account.name,
      provider: providerOf(quota, account),
      inheritsProvider: account.provider === undefined,
      kind: account.kind,
      models: account.models === undefined ? null : {
        implementer: modelLabel(account.models.implementer),
        fixer: modelLabel(account.models.fixer)
      },
      configMachines: account.kind === "claude-config"
        ? machines.filter((machine) => Object.hasOwn(account.configDirs, machine.name)).map((machine) => machine.name)
        : []
    }))
  },
  routing: routingSummary(routing)
})

const buildProjectSettings = (projects: ReadonlyArray<Project>) =>
  projects.map((project) => ({
    name: project.name,
    checkoutMachines: Object.keys(project.checkouts),
    mode: setting(project.mode ?? defaultDelivery, project.mode !== undefined),
    floor: project.floor ?? null,
    automaticMerge: setting(project.yolo ?? false, project.yolo !== undefined),
    instructions: project.instructions !== undefined,
    upstreamCount: setting(project.upstream?.length ?? 0, project.upstream !== undefined)
  }))

const waitCategory = (reason: string) => {
  if (reason === "no account has room" || reason === "no account has room for the dispatch route") return "quota"
  if (reason.startsWith("the token for ")) return "credential"
  return "other"
}

const priorityFloor = /^P([0-9]) is under the floor P([0-9]) of the project [A-Za-z0-9][A-Za-z0-9._-]*$/
type WaitExplanation = { readonly summary: string; readonly next: string | null }

const explainWait = (reason: string, category: ReturnType<typeof waitCategory>): WaitExplanation | null => {
  const floor = priorityFloor.exec(reason)
  if (floor !== null) {
    const priority = Number(floor[1])
    const minimum = Number(floor[2])
    if (isTaskPriority(priority) && isTaskPriority(minimum) && priority > minimum) {
      return {
        summary: `Priority P${priority} is below this project’s minimum, P${minimum}.`,
        next: `Raise the task’s priority to P${minimum} or lower the project’s minimum.`
      }
    }
  }
  switch (category) {
    case "quota": return { summary: "The scheduler could not select an account.", next: "Check the scheduler log or the task dispatch rules." }
    case "credential": return { summary: "An account credential was unavailable.", next: "Check the dispatch account’s credentials." }
    case "other": return null
  }
}

const buildWaitSettings = ({ at, reasons }: BeatWaits) => ({
  at: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(at) && Number.isFinite(Date.parse(at)) ? at : null,
  waits: Array.from(reasons).flatMap(([task, reason]) => {
    if (!taskIdPattern.test(task)) return []
    const category = waitCategory(reason)
    return [{ task, category, explanation: explainWait(reason, category) }]
  })
})

export const orcSettings = buildOrcSettings
export const dispatchSettings = buildDispatchSettings
export const projectSettings = buildProjectSettings
export const waitSettings = buildWaitSettings
