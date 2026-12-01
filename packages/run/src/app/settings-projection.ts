import { defaultHeavyTools, resolveHeavy } from "../entities/heavy-queue/index"
import { defaultDelivery, ownedBySweep, providerOf, throughFor, type DispatchConfig, type DispatchRouting, type OrcConfig, type Project, type Provider } from "../shared/config/index"
import { taskIdPattern } from "../shared/lib/index"
import type { BeatWaits } from "../widgets/beat/index"

const modelLabel = (model: string | undefined) => {
  if (model === undefined) return null
  return /^[A-Za-z0-9._-]+\/[A-Za-z0-9._:@+-]+(?:\/[A-Za-z0-9._:@+-]+)*$/.test(model)
    ? { kind: "model" as const, value: model }
    : { kind: "hidden" as const }
}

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

export const orcSettings = (config: OrcConfig) => {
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
    reviewers: config.reviewers?.map(({ provider, model }) => ({ provider, model: modelLabel(model) })) ?? null,
    review: config.review,
    heavy: {
      builtInCommands: defaultHeavyTools,
      customCommandCount: heavy.commands.length,
      customGroup: config.heavy?.group !== undefined,
      limit: heavy.limit,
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

export const dispatchSettings = ({ machines, quota, routing }: DispatchConfig) => ({
  machines: machines.map((machine) => ({
    name: machine.name,
    slots: machine.slots,
    pinnedOnly: machine.pinnedOnly ?? false,
    loadLimit: machine.loadLimit ?? null,
    loadLimitSupported: ownedBySweep(machine),
    start: !ownedBySweep(machine) ? "custom" : throughFor(machine) === null ? "local-runner" : "forwarded-runner",
    renew: machine.renew !== undefined
  })),
  quota: {
    provider: quota.provider,
    floorPercent: quota.floorPercent,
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

export const projectSettings = (projects: ReadonlyArray<Project>) =>
  projects.map((project) => ({
    name: project.name,
    checkoutMachines: Object.keys(project.checkouts),
    mode: project.mode ?? defaultDelivery,
    floor: project.floor ?? null,
    automaticMerge: project.yolo ?? false,
    instructions: project.instructions !== undefined,
    upstreamCount: project.upstream?.length ?? 0
  }))

const waitCategory = (reason: string) => {
  if (reason === "no account has room" || reason === "no account has room for the dispatch route") return "quota"
  if (reason.startsWith("the token for ")) return "credential"
  return "placement"
}

export const waitSettings = ({ at, reasons }: BeatWaits) => ({
  at: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(at) && Number.isFinite(Date.parse(at)) ? at : null,
  waits: Array.from(reasons).flatMap(([task, reason]) =>
    taskIdPattern.test(task) ? [{ task, category: waitCategory(reason) }] : [])
})
