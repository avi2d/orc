import { afterAll, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Array as Arr, Effect } from "effect"
import { recordRun } from "../../packages/run/src/entities/run-history/index"
import { finishChecked } from "../../packages/run/src/features/running-a-task/review-loop"
import { failedReport, type HistoryRun } from "../../packages/run/src/features/running-a-task/run-record"
import { mapReviewers } from "../../packages/run/src/features/running-a-task/run-deliverer"
import type { ReviewerPick, ReviewTurns } from "../../packages/run/src/features/running-a-task/run-ops"
import { providerOfModel, type ProviderRoom, type ReviewerMap } from "../../packages/run/src/shared/config/index"
import { freshPlan, historyFor, openDb, runLoopCheckpoints } from "../lib/run-loop-helpers"
import type { FakeAgent } from "../lib/fake-ops"
import { addOrigin, cleanFinish, git, pushBase, readyToCheck, recordingKinds, reviewer, runDirectPrStep, runOrcDeliveryStep, sandboxResult, seedRepo, sessionEnding, withHome, withOrigin, withRepo } from "./run-helpers"

const readyBranchAt = (root: string) => {
  const home = join(root, "home")
  return { dir: join(root, "repo"), origin: join(root, "origin"), home, worktreeDir: join(home, "worktree") }
}

const readyBranchTemplate = await (async () => {
  const root = await mkdtemp(join(tmpdir(), "orc-ready-template-"))
  const { dir, origin, home, worktreeDir } = readyBranchAt(root)
  await Promise.all([mkdir(dir), mkdir(origin), mkdir(home)])
  await seedRepo(dir)
  addOrigin(dir, origin)
  const baseBranch = pushBase(dir)
  const sha = await readyToCheck(dir, home)
  git(dir, ["clone", "-q", "--shared", "-b", "orc/test", dir, worktreeDir])
  git(worktreeDir, ["config", "user.name", "orc test"])
  git(worktreeDir, ["config", "user.email", "orc@test.invalid"])
  git(worktreeDir, ["remote", "set-url", "origin", origin])
  git(worktreeDir, ["remote", "set-head", "origin", baseBranch])
  await writeFile(join(worktreeDir, ".no-mistakes.yaml"), "commands:\n  lint: bun run lint\n")
  return { root, sha }
})()

afterAll(() => rm(readyBranchTemplate.root, { recursive: true, force: true }))

// One cp process copies the tree faster than fs.cp, which copies file by file.
const copyTree = (from: string, to: string): void => {
  const copied = Bun.spawnSync(["cp", "-a", from + "/.", to])
  if (copied.exitCode !== 0) throw new Error("the ready branch copy failed: " + copied.stderr.toString())
}

// Git keeps the remote URLs and the shared object store as absolute paths, so a copy points at the template until these are rewritten.
const filesNamingTheRoot = ["repo/.git/config", "home/worktree/.git/config", "home/worktree/.git/objects/info/alternates"]

const withReadyBranch = async (use: (ready: { readonly dir: string; readonly home: string; readonly sha: string; readonly kinds: Array<string>; readonly worktreeDir: string }) => Promise<void>): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "orc-ready-branch-"))
  try {
    copyTree(readyBranchTemplate.root, root)
    await Promise.all(filesNamingTheRoot.map(async (file) => {
      const path = join(root, file)
      await writeFile(path, (await readFile(path, "utf8")).replaceAll(readyBranchTemplate.root, root))
    }))
    const { dir, home, worktreeDir } = readyBranchAt(root)
    await use({ dir, home, sha: readyBranchTemplate.sha, kinds: [], worktreeDir })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

const withDirectBranch = (use: (ready: { readonly dir: string; readonly home: string; readonly sha: string }) => Promise<void>): Promise<void> =>
  withRepo((dir) =>
    withHome((home) =>
      withOrigin(dir, async () => {
        const sha = await readyToCheck(dir, home)
        await use({ dir, home, sha })
      })
    )
  )

const lintPasses = async () => ({ stdout: "lint ok", stderr: "", exitCode: 0 })
const room = { kind: "room" } as const
const exhausted = { kind: "no-room", reason: "2% left, floor 10%" } as const
const unread: ProviderRoom = { kind: "no-room", reason: "no reading" }

const approvedMap: ReviewerMap = {
  "claude-bridge/claude-opus-5-5": {
    otherFamily: ["openai/gpt-6.2-sol", "openai/gpt-6.2-astra"],
    sameFamily: ["claude-bridge/claude-opus-5-5", "claude-bridge/claude-sonnet-5-5"]
  },
  "claude-bridge/claude-sonnet-5-5": {
    otherFamily: ["openai/gpt-6.2-sol", "openai/gpt-6.2-astra"],
    sameFamily: ["claude-bridge/claude-opus-5-5", "claude-bridge/claude-sonnet-5-5"]
  },
  "claude-bridge/claude-haiku-5-5": {
    otherFamily: ["openai/gpt-6.2-sol", "openai/gpt-6.2-astra"],
    sameFamily: ["claude-bridge/claude-opus-5-5", "claude-bridge/claude-sonnet-5-5"]
  },
  "openai/gpt-6.2-sol": {
    otherFamily: ["claude-bridge/claude-opus-5-5", "claude-bridge/claude-sonnet-5-5"],
    sameFamily: ["openai/gpt-6.2-sol", "openai/gpt-6.2-astra"]
  },
  "openai/gpt-6.2-astra": {
    otherFamily: ["claude-bridge/claude-opus-5-5", "claude-bridge/claude-sonnet-5-5"],
    sameFamily: ["openai/gpt-6.2-sol", "openai/gpt-6.2-astra"]
  },
  "openai/gpt-6.1-terra": {
    otherFamily: ["claude-bridge/claude-opus-5-5", "claude-bridge/claude-sonnet-5-5"],
    sameFamily: ["openai/gpt-6.2-sol", "openai/gpt-6.2-astra"]
  },
  "openai/gpt-6-luna": {
    otherFamily: ["claude-bridge/claude-opus-5-5", "claude-bridge/claude-sonnet-5-5"],
    sameFamily: ["openai/gpt-6.2-sol", "openai/gpt-6.2-astra"]
  },
  "opencode-go/muse-spark-1.3-contributor": {
    otherFamily: ["claude-bridge/claude-opus-5-5", "claude-bridge/claude-sonnet-5-5"],
    sameFamily: ["opencode-go/muse-spark-1.3-contributor"]
  },
  default: {
    otherFamily: ["claude-bridge/claude-opus-5-5", "claude-bridge/claude-sonnet-5-5"],
    sameFamily: ["author"]
  }
}

const allProvidersRoom: Readonly<Partial<Record<string, ProviderRoom>>> = { "claude-bridge": room, openai: room, "opencode-go": room, acme: room }

const unopened = () => Effect.die(new Error("the fake sandbox runs every review"))

// A room named by model wins over its provider's, so one model can be out of quota while its provider has room.
const mapTurns = (
  map: ReviewerMap,
  rooms: Readonly<Partial<Record<string, ProviderRoom>>>,
  opened: Array<string> = [],
  readings: Array<number> = []
): ReviewTurns =>
  mapReviewers({
    map,
    reviewer,
    readRoom: Effect.sync(() => {
      readings.push(readings.length + 1)
      return (model: string) => rooms[model] ?? rooms[providerOfModel(model)] ?? unread
    }),
    openReviewer: (model) => Effect.sync(() => {
      opened.push(model)
      return unopened
    })
  }).pipe(Effect.map(Arr.map((pick): ReviewerPick => (runAgent, eligibility) =>
    Effect.map(pick(runAgent, eligibility), (picked) => ({ ...picked, runAgent })))))

const resumeMap: ReviewerMap = { default: { otherFamily: ["beta/reviewer", "gamma/reviewer"], sameFamily: ["author"] } }

const pickWith = (rooms: Readonly<Partial<Record<string, ProviderRoom>>>): ReviewTurns =>
  Effect.map(mapTurns(resumeMap, rooms), ([first]) => [first])

const passReview = async (sessionsDir: string) => {
  const sessionFile = join(sessionsDir, "review.jsonl")
  await writeFile(sessionFile, sessionEnding({ ...cleanFinish, content: [{ type: "text", text: "[]" }] }))
  return { sessionFile, commits: [] }
}

const passBetaReview = (model: string, sessionsDir: string) => {
  expect(model).toBe("beta/reviewer")
  return passReview(sessionsDir)
}

const cleanReviewer = (sha: string, model: string, kinds: Array<string>) =>
  recordingKinds(async (run, sessionsDir) => {
    if (run.agent.kind !== "reviewer") return sandboxResult(sha)(run, sessionsDir)
    expect(run.agent.model).toBe(model)
    return passReview(sessionsDir)
  }, kinds)

const errorFinding = (topic: string) => [{ topic, id: "missing-file", file: "fix.txt", line: null, severity: "error", action: "Add the file.", description: "The file is missing." }]
const askUserWarning = { topic: "flag-name", id: "confirm-flag-name", file: "flags.ts", line: null, severity: "warning", action: "ask-user", description: "Confirm the public flag name." }

const replyFindings = async (sessionsDir: string, name: string, findings: ReadonlyArray<unknown>) => {
  const sessionFile = join(sessionsDir, name + ".jsonl")
  await writeFile(sessionFile, sessionEnding({ ...cleanFinish, content: [{ type: "text", text: JSON.stringify(findings) }] }))
  return { sessionFile, commits: [] }
}

const commitFix = async (worktreeDir: string, sessionsDir: string, name: string) => {
  await writeFile(join(worktreeDir, name + ".txt"), name)
  git(worktreeDir, ["add", name + ".txt"])
  git(worktreeDir, ["commit", "-qm", "Fix " + name])
  const sessionFile = join(sessionsDir, name + ".jsonl")
  await writeFile(sessionFile, sessionEnding(cleanFinish))
  return { sessionFile, commits: [{ sha: git(worktreeDir, ["rev-parse", "HEAD"]) }] }
}

const commitSendBack = async (worktreeDir: string, sessionsDir: string) => {
  await writeFile(join(worktreeDir, "send-back.txt"), "applied")
  git(worktreeDir, ["add", "send-back.txt"])
  git(worktreeDir, ["commit", "-qm", "Apply the send-back"])
  const sessionFile = join(sessionsDir, "implement.jsonl")
  await writeFile(sessionFile, sessionEnding(cleanFinish))
  return { sessionFile, commits: [{ sha: git(worktreeDir, ["rev-parse", "HEAD"]) }] }
}

const reviewsAs = (sha: string, reviewed: Array<string>): FakeAgent => async (run, sessionsDir) => {
  if (run.agent.kind !== "reviewer") return sandboxResult(sha)(run, sessionsDir)
  reviewed.push(run.agent.model)
  return passReview(sessionsDir)
}

describe("each change gets two reviews from the approved reviewer map, each in its own reviewer session", () => {
  test.each([
    ["a Claude writer", "claude-bridge/claude-opus-5-5", "openai/gpt-6.2-sol", "claude-bridge/claude-opus-5-5"],
    ["an OpenAI writer", "openai/gpt-6.2-astra", "claude-bridge/claude-opus-5-5", "openai/gpt-6.2-sol"],
    ["a Muse Spark writer", "opencode-go/muse-spark-1.3-contributor", "claude-bridge/claude-opus-5-5", "opencode-go/muse-spark-1.3-contributor"],
    ["an unlisted writer under default", "acme/coder", "claude-bridge/claude-opus-5-5", "acme/coder"]
  ] as const)("%s gets review 1 from the other family and review 2 from its own, instead of one review", async (_writer, writerModel, otherFamily, sameFamily) => {
    await withReadyBranch(async ({ dir, home, sha, worktreeDir }) => {
      const reviewed: Array<string> = []
      const opened: Array<string> = []
      const outcome = await runOrcDeliveryStep(dir, home, reviewsAs(sha, reviewed), lintPasses, mapTurns(approvedMap, allProvidersRoom, opened),
        { worktreeDir, implementerModel: writerModel, fixerModel: writerModel })
      expect(reviewed.slice(0, 2)).toEqual([otherFamily, sameFamily])
      expect(opened.slice(0, 2)).toEqual([otherFamily, sameFamily])
      expect(outcome.stepAgents).toContainEqual({ name: "review", model: otherFamily, thinking: "high" })
      expect(outcome.stepAgents).toContainEqual({ name: "review", model: sameFamily, thinking: "high" })
      expect(outcome.ghCalls).toContain("pr create --head orc/test")
    })
  })

  test("reviews round 2 of a Claude change fixed by an OpenAI model on the other family again, instead of parking for a family the fixer used", async () => {
    await withReadyBranch(async ({ dir, home, sha, kinds, worktreeDir }) => {
      const reviewed: Array<string> = []
      const agent = recordingKinds(async (run, sessionsDir) => {
        if (run.agent.kind === "implementer") return sandboxResult(sha)(run, sessionsDir)
        if (run.agent.kind === "fixer") return commitFix(worktreeDir, sessionsDir, "round-1-fix")
        reviewed.push(run.agent.model)
        return replyFindings(sessionsDir, "review-" + reviewed.length.toString(), reviewed.length === 1 ? errorFinding("missing-file") : [])
      }, kinds)
      const outcome = await runOrcDeliveryStep(dir, home, agent, lintPasses, mapTurns(approvedMap, allProvidersRoom),
        { worktreeDir, implementerModel: "claude-bridge/claude-opus-5-5", fixerModel: "openai/gpt-6.2-sol" })
      expect(kinds).toEqual(["implementer", "reviewer", "reviewer", "fixer", "reviewer", "reviewer", "reviewer"])
      expect(reviewed).toEqual(["openai/gpt-6.2-sol", "claude-bridge/claude-opus-5-5", "openai/gpt-6.2-sol", "claude-bridge/claude-opus-5-5", "openai/gpt-6.2-sol"])
      expect(outcome.report.waitingForReviewer).toBeUndefined()
      expect(outcome.ghCalls).toContain("pr create --head orc/test")
    })
  })

  test("skips the first other-family model while it is out of quota and reviews on the backup, instead of waiting", async () => {
    await withReadyBranch(async ({ dir, home, sha, worktreeDir }) => {
      const reviewed: Array<string> = []
      const rooms = { ...allProvidersRoom, "openai/gpt-6.2-sol": exhausted }
      const outcome = await runOrcDeliveryStep(dir, home, reviewsAs(sha, reviewed), lintPasses, mapTurns(approvedMap, rooms),
        { worktreeDir, implementerModel: "claude-bridge/claude-opus-5-5", fixerModel: "claude-bridge/claude-opus-5-5" })
      expect(reviewed.slice(0, 2)).toEqual(["openai/gpt-6.2-astra", "claude-bridge/claude-opus-5-5"])
      expect(outcome.stepAgents).not.toContainEqual({ name: "review", model: "openai/gpt-6.2-sol", thinking: "high" })
      expect(outcome.ghCalls).toContain("pr create --head orc/test")
    })
  })

  test("waits and names the review and each skipped model when review 1 has no model left, instead of opening a PR", async () => {
    await withReadyBranch(async ({ dir, home, sha, kinds, worktreeDir }) => {
      const rooms = { ...allProvidersRoom, "claude-bridge": exhausted }
      const outcome = await runOrcDeliveryStep(dir, home, recordingKinds(sandboxResult(sha), kinds), lintPasses, mapTurns(approvedMap, rooms),
        { worktreeDir, implementerModel: "openai/gpt-6.2-astra", fixerModel: "openai/gpt-6.2-astra" })
      expect(kinds).toEqual(["implementer"])
      expect(outcome.report.waitingForReviewer).toBe(true)
      expect(outcome.report.endReason).toContain("review 1 (other family)")
      expect(outcome.report.endReason).toContain("claude-bridge/claude-opus-5-5 (2% left, floor 10%)")
      expect(outcome.report.endReason).toContain("claude-bridge/claude-sonnet-5-5 (2% left, floor 10%)")
      expect(outcome.ghCalls).not.toContain("pr create")
      const wait: unknown = await Bun.file(join(home, "runs", outcome.report.runId, "reviewer-wait.json")).json()
      expect(wait).toMatchObject({ change: { writerModel: "openai/gpt-6.2-astra", sandbox: "nono" } })
    })
  })

  test("waits before review 1 runs when review 2 has no model left, instead of spending review 1", async () => {
    await withHome(async (home) => {
      const writer = "opencode-go/muse-spark-1.3-contributor"
      const rooms = { ...allProvidersRoom, "opencode-go": exhausted }
      const seed = await Effect.runPromise(historyFor("review-wait", home, home, "2026-10-19T10:00:00.000Z", "git"))
      const run = {
        ...seed, agent: { ...seed.agent, model: writer },
        delivery: { kind: "orc", maxFixRounds: 1, opener: seed.delivery.opener, reviewers: mapTurns(approvedMap, rooms) }
      } satisfies HistoryRun
      await mkdir(run.runDir, { recursive: true })
      const db = await openDb(home)
      try {
        await Effect.runPromise(recordRun(db, { id: run.runId, project: home, branch: run.branch, taskFile: run.taskPath, status: "running", started: run.started }))
        const unexpectedTurn = () => Effect.die(new Error("no agent or check should run while waiting for review 2"))
        const report = await Effect.runPromise(finishChecked({
          run, ops: { runAgent: unexpectedTurn, execCheck: unexpectedTurn }, checkpoints: { ...runLoopCheckpoints(db, run), reviewStart: unexpectedTurn }, plan: freshPlan,
          base: { ...failedReport(run, ""), prLink: null, implementPassed: true, markerVerified: true },
          rounds: [], fixes: [], commits: [], checksBase: "", fixReview: unexpectedTurn, readChecks: unexpectedTurn
        }))
        expect(report.waitingForReviewer).toBe(true)
        expect(report.endReason).toContain("review 2 (same family)")
        expect(report.endReason).toContain(writer + " (2% left, floor 10%)")
      } finally {
        db.close()
      }
    })
  })

  test("reads the quota once for both reviews of a round instead of once per review", async () => {
    await withReadyBranch(async ({ dir, home, sha, kinds, worktreeDir }) => {
      const readings: Array<number> = []
      const rooms = { ...allProvidersRoom, "opencode-go": exhausted }
      const outcome = await runOrcDeliveryStep(dir, home, recordingKinds(sandboxResult(sha), kinds), lintPasses, mapTurns(approvedMap, rooms, [], readings),
        { worktreeDir, implementerModel: "opencode-go/muse-spark-1.3-contributor", fixerModel: "opencode-go/muse-spark-1.3-contributor" })
      expect(outcome.report.waitingForReviewer).toBe(true)
      expect(readings).toEqual([1])
    })
  })
})

describe("a direct-PR run takes its two reviews from the same map", () => {
  const missing = { topic: "missing-file", id: "missing-file", file: "fix.txt", line: null, severity: "blocker", action: "Add the file.", description: "The file is missing." }
  const unusedFlag = { ...missing, topic: "unused-flag", id: "unused-flag", file: "flags.ts", severity: "minor", description: "The flag is never read." }
  const renamedMissing = { ...missing, id: "absent-file", severity: "major" }

  test("merges the two reviews' findings once each instead of listing a shared finding twice", async () => {
    await withDirectBranch(async ({ dir, home, sha }) => {
      const reviewed: Array<string> = []
      const answers: Readonly<Record<string, ReadonlyArray<unknown>>> = {
        "openai/gpt-6.2-sol": [missing],
        "claude-bridge/claude-opus-5-5": [renamedMissing, unusedFlag]
      }
      const agent: FakeAgent = async (run, sessionsDir) => {
        if (run.agent.kind !== "reviewer") return sandboxResult(sha)(run, sessionsDir)
        reviewed.push(run.agent.model)
        return replyFindings(sessionsDir, "review-" + reviewed.length.toString(), answers[run.agent.model] ?? [])
      }
      const outcome = await runDirectPrStep(dir, home, agent, lintPasses, mapTurns(approvedMap, allProvidersRoom), { implementerModel: "claude-bridge/claude-sonnet-5-5" })
      expect(reviewed).toEqual(["openai/gpt-6.2-sol", "claude-bridge/claude-opus-5-5", "openai/gpt-6.2-sol"])
      const merged: unknown = await Bun.file(join(home, "runs", outcome.report.runId, "reviews-1.json")).json()
      expect(merged).toEqual([missing, unusedFlag])
      expect(outcome.ghCalls).toContain("pr create --head orc/test")
    })
  })

  test("opens the PR with review 1's findings and names the failed review 2, instead of dropping review 1", async () => {
    await withDirectBranch(async ({ dir, home, sha }) => {
      const reviewed: Array<string> = []
      const agent: FakeAgent = async (run, sessionsDir) => {
        if (run.agent.kind !== "reviewer") return sandboxResult(sha)(run, sessionsDir)
        reviewed.push(run.agent.model)
        const name = "review-" + reviewed.length.toString()
        if (run.agent.model === "openai/gpt-6.2-sol") return replyFindings(sessionsDir, name, [missing])
        const sessionFile = join(sessionsDir, name + ".jsonl")
        await writeFile(sessionFile, sessionEnding({ ...cleanFinish, content: [{ type: "text", text: "No findings JSON here." }] }))
        return { sessionFile, commits: [] }
      }
      const outcome = await runDirectPrStep(dir, home, agent, lintPasses, mapTurns(approvedMap, allProvidersRoom), { implementerModel: "claude-bridge/claude-sonnet-5-5" })
      expect(reviewed).toEqual(["openai/gpt-6.2-sol", "claude-bridge/claude-opus-5-5", "claude-bridge/claude-opus-5-5", "openai/gpt-6.2-sol"])
      const merged: unknown = await Bun.file(join(home, "runs", outcome.report.runId, "reviews-1.json")).json()
      expect(merged).toEqual([missing])
      expect(outcome.report.endReason).toContain("The review turn recorded 1 finding")
      expect(outcome.report.endReason).toContain("Review 2 failed, so only the findings of the reviews before it count")
      expect(outcome.ghCalls).toContain("pr create --head orc/test")
    })
  })

  test("waits instead of opening a PR when review 1 has no model left", async () => {
    await withDirectBranch(async ({ dir, home, sha }) => {
      const kinds: Array<string> = []
      const rooms = { ...allProvidersRoom, openai: exhausted }
      const outcome = await runDirectPrStep(dir, home, recordingKinds(sandboxResult(sha), kinds), lintPasses, mapTurns(approvedMap, rooms), { implementerModel: "claude-bridge/claude-haiku-5-5" })
      expect(kinds).toEqual(["implementer"])
      expect(outcome.report.waitingForReviewer).toBe(true)
      expect(outcome.report.endReason).toContain("openai/gpt-6.2-sol (2% left, floor 10%); openai/gpt-6.2-astra (2% left, floor 10%)")
      expect(outcome.ghCalls).not.toContain("pr create")
    })
  })
})

describe("an orc run that waits for a reviewer resumes the same branch", () => {
  test("parks without a PR and reviews on the first model that recovers, instead of failing the run", async () => {
    await withReadyBranch(async ({ dir, home, sha, kinds, worktreeDir }) => {
      const outcome = await runOrcDeliveryStep(dir, home, recordingKinds(sandboxResult(sha), kinds), lintPasses,
        pickWith({ acme: room, beta: exhausted, gamma: exhausted }), { worktreeDir })
      expect(kinds).toEqual(["implementer"])
      expect(outcome.steps).toContainEqual({ name: "review", status: "failed" })
      expect(outcome.stepAgents).toContainEqual({ name: "review", model: null, thinking: null })
      expect(JSON.stringify(outcome.runSignals)).toContain("review-failure")
      expect(outcome.report.endReason).toContain("has no model left")
      expect(outcome.report.prLink).toBeNull()
      expect(outcome.ghCalls).not.toContain("pr create")

      const resumed = await runOrcDeliveryStep(dir, home, cleanReviewer(sha, "beta/reviewer", kinds), lintPasses,
        pickWith({ acme: room, beta: room, gamma: exhausted }),
        { worktreeDir, resumeRun: outcome.report.runId, implementerModel: "beta/coder", fixerModel: "beta/coder" })
      expect(kinds).toEqual(["implementer", "reviewer", "reviewer"])
      expect(resumed.stepAgents).toContainEqual({ name: "review", model: "beta/reviewer", thinking: "high" })
      expect(resumed.ghCalls).toContain("pr create --head orc/test")
    })
  })

  test("picks the resumed reviews by the branch's first implementer instead of the implementer dispatch hands the resumed run", async () => {
    await withReadyBranch(async ({ dir, home, sha, kinds, worktreeDir }) => {
      const parked = await runOrcDeliveryStep(dir, home, recordingKinds(sandboxResult(sha), kinds), lintPasses,
        mapTurns(approvedMap, { ...allProvidersRoom, openai: exhausted }),
        { worktreeDir, implementerModel: "claude-bridge/claude-opus-5-5", fixerModel: "claude-bridge/claude-opus-5-5" })
      expect(parked.report.waitingForReviewer).toBe(true)

      const reviewed: Array<string> = []
      const resumed = await runOrcDeliveryStep(dir, home, reviewsAs(sha, reviewed), lintPasses, mapTurns(approvedMap, allProvidersRoom),
        { worktreeDir, resumeRun: parked.report.runId, implementerModel: "openai/gpt-6.2-astra", fixerModel: "openai/gpt-6.2-astra" })
      expect(reviewed.slice(0, 2)).toEqual(["openai/gpt-6.2-sol", "claude-bridge/claude-opus-5-5"])
      expect(resumed.ghCalls).toContain("pr create --head orc/test")
    })
  })

  test("reruns the checks and lets the recovered provider review instead of applying a parked send-back again", async () => {
    await withReadyBranch(async ({ dir, home, sha, kinds, worktreeDir }) => {
      const checksThenPass = async () => {
        kinds.push("checks")
        return lintPasses()
      }
      const opened = await runOrcDeliveryStep(dir, home, cleanReviewer(sha, "beta/reviewer", kinds), checksThenPass,
        pickWith({ acme: room, beta: room, gamma: room }), { worktreeDir })
      const sentBack = [{ question: "send-back", answer: "rename the flag", decider: "owner" as const }]
      const parked = await runOrcDeliveryStep(dir, home, recordingKinds(sandboxResult(sha), kinds), checksThenPass,
        pickWith({ acme: room, beta: exhausted, gamma: exhausted }),
        { worktreeDir, resumeRun: opened.report.runId, answers: sentBack })
      expect(parked.report.endReason).toContain("has no model left")
      kinds.length = 0

      const resumed = await runOrcDeliveryStep(dir, home, cleanReviewer(sha, "beta/reviewer", kinds), checksThenPass,
        pickWith({ acme: room, beta: room, gamma: exhausted }),
        { worktreeDir, resumeRun: parked.report.runId, runId: "step-run-3", answers: sentBack, implementerModel: "beta/coder", fixerModel: "beta/coder" })
      expect(kinds).toEqual(["checks", "reviewer", "reviewer"])
      expect(resumed.stepAgents).toContainEqual({ name: "review", model: "beta/reviewer", thinking: "high" })
      expect(resumed.steps).toContainEqual({ name: "review", status: "passed" })
    })
  })

  test("applies only the new send-back instead of dropping it with the one already applied", async () => {
    await withReadyBranch(async ({ dir, home, sha, kinds, worktreeDir }) => {
      const opened = await runOrcDeliveryStep(dir, home, cleanReviewer(sha, "beta/reviewer", kinds), lintPasses,
        pickWith({ acme: room, beta: room, gamma: room }), { worktreeDir })
      const applied = { question: "send-back", answer: "rename the first flag", decider: "owner" as const }
      const added = { question: "send-back-2", answer: "remove the old example", decider: "owner" as const }
      const parked = await runOrcDeliveryStep(dir, home, recordingKinds(sandboxResult(sha), kinds), lintPasses,
        pickWith({ acme: room, beta: exhausted, gamma: exhausted }),
        { worktreeDir, resumeRun: opened.report.runId, answers: [applied] })
      expect(parked.report.waitingForReviewer).toBe(true)
      kinds.length = 0

      const applyNew = recordingKinds(async (run, sessionsDir) => {
        if (run.agent.kind === "reviewer") return passBetaReview(run.agent.model, sessionsDir)
        expect(run.prompt).not.toContain(applied.answer)
        expect(run.prompt).toContain(added.answer)
        return commitSendBack(worktreeDir, sessionsDir)
      }, kinds)
      const resumed = await runOrcDeliveryStep(dir, home, applyNew, lintPasses,
        pickWith({ acme: room, beta: room, gamma: room }),
        { worktreeDir, resumeRun: parked.report.runId, runId: "step-run-3", answers: [applied, added], implementerModel: "beta/coder" })
      expect(kinds).toEqual(["implementer", "reviewer", "reviewer"])
      expect(resumed.ghCalls).toContain("pr create --head orc/test")
    })
  })

})

describe("a new send-back on a reviewer quota resume starts a fresh review cycle", () => {
  test("gives the new send-back's findings a fix round instead of inheriting the two rounds the parked run spent", async () => {
    await withReadyBranch(async ({ dir, home, sha, kinds, worktreeDir }) => {
      const rooms: Record<string, ProviderRoom> = { acme: room, beta: room, gamma: exhausted }
      const pick = pickWith(rooms)
      const opened = await runOrcDeliveryStep(dir, home, cleanReviewer(sha, "beta/reviewer", kinds), lintPasses, pick, { worktreeDir })
      const first = { question: "send-back", answer: "rename the first flag", decider: "owner" as const }
      const second = { question: "send-back-2", answer: "remove the old example", decider: "owner" as const }

      let fixesInParkedRun = 0
      const spendBothRounds = recordingKinds(async (run, sessionsDir) => {
        if (run.agent.kind === "reviewer") return replyFindings(sessionsDir, "review-" + kinds.length.toString(), [askUserWarning, ...errorFinding("parked-" + kinds.length.toString())])
        if (run.agent.kind === "implementer") return commitSendBack(worktreeDir, sessionsDir)
        fixesInParkedRun += 1
        if (fixesInParkedRun === 2) rooms.beta = exhausted
        return commitFix(worktreeDir, sessionsDir, "parked-fix-" + fixesInParkedRun.toString())
      }, kinds)
      kinds.length = 0
      const parked = await runOrcDeliveryStep(dir, home, spendBothRounds, lintPasses, pick,
        { worktreeDir, resumeRun: opened.report.runId, answers: [first] })
      expect(kinds).toEqual(["implementer", "reviewer", "fixer", "reviewer", "fixer"])
      expect(parked.report.waitingForReviewer).toBe(true)
      const wait: unknown = await Bun.file(join(home, "runs", parked.report.runId, "reviewer-wait.json")).json()
      expect(wait).toMatchObject({ sentPerRound: [errorFinding("parked-2"), errorFinding("parked-4")] })

      rooms.beta = room
      let reviewsInResumedRun = 0
      const fixNewFindings = recordingKinds(async (run, sessionsDir) => {
        if (run.agent.kind === "reviewer") {
          reviewsInResumedRun += 1
          return replyFindings(sessionsDir, "resumed-review-" + reviewsInResumedRun.toString(), reviewsInResumedRun === 1 ? errorFinding("resumed") : [])
        }
        if (run.agent.kind === "implementer") {
          expect(run.prompt).toContain(second.answer)
          return commitFix(worktreeDir, sessionsDir, "send-back-2")
        }
        return commitFix(worktreeDir, sessionsDir, "resumed-fix")
      }, kinds)
      kinds.length = 0
      const resumed = await runOrcDeliveryStep(dir, home, fixNewFindings, lintPasses, pick,
        { worktreeDir, resumeRun: parked.report.runId, runId: "step-run-3", answers: [first, second] })
      expect(kinds).toEqual(["implementer", "reviewer", "fixer", "reviewer", "reviewer"])
      expect(resumed.ghCalls).toContain("pr create --head orc/test")
      const body = await Bun.file(join(home, "runs", resumed.report.runId, "pr-body.md")).text()
      expect(body).not.toContain(askUserWarning.description)
    })
  })
})

describe("reviewer quota resumes preserve the review cycle and checks budget", () => {
  test("does not drop an earlier ask-user warning from the PR body after repeated quota resumes", async () => {
    await withReadyBranch(async ({ dir, home, sha, kinds, worktreeDir }) => {
      const rooms: Record<string, ProviderRoom> = { beta: room, gamma: exhausted }
      const pick = pickWith(rooms)
      const reviewThenPark = recordingKinds(async (run, sessionsDir) => {
        if (run.agent.kind === "implementer") return sandboxResult(sha)(run, sessionsDir)
        if (run.agent.kind === "reviewer") return replyFindings(sessionsDir, "review", [askUserWarning, ...errorFinding("missing-file")])
        rooms.beta = exhausted
        return commitFix(worktreeDir, sessionsDir, "review-fix")
      }, kinds)
      const parked = await runOrcDeliveryStep(dir, home, reviewThenPark, lintPasses, pick, { worktreeDir })
      expect(parked.report.waitingForReviewer).toBe(true)
      expect(parked.report.fixAttempts).toBe(1)
      expect(parked.ghCalls).not.toContain("pr create")

      const stillWaiting = await runOrcDeliveryStep(dir, home, cleanReviewer(sha, "beta/reviewer", kinds), lintPasses, pick,
        { worktreeDir, resumeRun: parked.report.runId })
      expect(stillWaiting.report.waitingForReviewer).toBe(true)
      rooms.beta = room
      const resumed = await runOrcDeliveryStep(dir, home, cleanReviewer(sha, "beta/reviewer", kinds), lintPasses, pick,
        { worktreeDir, resumeRun: stillWaiting.report.runId, runId: "step-run-3" })
      expect(resumed.ghCalls).toContain("pr create --head orc/test")
      expect(resumed.report.fixAttempts).toBe(1)
      const body = await Bun.file(join(home, "runs", resumed.report.runId, "pr-body.md")).text()
      expect(body).toContain(askUserWarning.description)
      expect(body).toContain("Left because it asks the user.")
    })
  })

  test.each([true, false])("does not spend the checks-fix budget on inherited review fixes (checks recover: %s)", async (recover) => {
    await withReadyBranch(async ({ dir, home, sha, kinds, worktreeDir }) => {
      const rooms: Record<string, ProviderRoom> = { beta: room, gamma: exhausted }
      const pick = pickWith(rooms)
      let checks = 0
      let reviews = 0
      let fixes = 0
      const spendCheckAndReviewFixes = recordingKinds(async (run, sessionsDir) => {
        if (run.agent.kind === "implementer") return sandboxResult(sha)(run, sessionsDir)
        if (run.agent.kind === "reviewer") {
          reviews += 1
          return replyFindings(sessionsDir, "review-" + reviews.toString(), errorFinding("round-" + reviews.toString()))
        }
        fixes += 1
        if (fixes === 3) rooms.beta = exhausted
        return commitFix(worktreeDir, sessionsDir, "fix-" + fixes.toString())
      }, kinds)
      const parked = await runOrcDeliveryStep(dir, home, spendCheckAndReviewFixes, async () => {
        checks += 1
        return checks === 1 ? { stdout: "", stderr: "lint failed", exitCode: 1 } : lintPasses()
      }, pick, { worktreeDir })
      expect(parked.report.waitingForReviewer).toBe(true)
      expect(parked.report.fixes.map(({ attempt }) => attempt)).toEqual([1, 2, 3])
      await writeFile(join(dir, "main-update.txt"), "main advanced while waiting")
      git(dir, ["add", "main-update.txt"])
      git(dir, ["commit", "-qm", "Advance main while waiting"])
      git(dir, ["push"])

      rooms.beta = room
      checks = 0
      const reviewInputs: Array<{ readonly prompt: string; readonly diff: string }> = []
      const fixChecksThenReview = recordingKinds(async (run, sessionsDir) => {
        if (run.agent.kind === "reviewer") {
          const diffFile = /fix diff sits in ([^\n]+)\./.exec(run.prompt)?.[1]
          reviewInputs.push({ prompt: run.prompt, diff: diffFile === undefined ? "" : await Bun.file(diffFile).text() })
          return passReview(sessionsDir)
        }
        expect(run.agent.kind).toBe("fixer")
        fixes += 1
        return commitFix(worktreeDir, sessionsDir, "fix-" + fixes.toString())
      }, kinds)
      const resumed = await runOrcDeliveryStep(dir, home, fixChecksThenReview, async () => {
        checks += 1
        return recover && checks > 2 ? lintPasses() : { stdout: "", stderr: "lint failed after rebase", exitCode: 1 }
      }, pick, { worktreeDir, resumeRun: parked.report.runId })
      expect(await Bun.file(join(worktreeDir, "main-update.txt")).text()).toBe("main advanced while waiting")
      expect(resumed.report.fixes.map(({ attempt }) => attempt)).toEqual([1, 2, 3, 4, 5])
      expect(checks).toBe(3)
      expect(resumed.report.completed).toBe(recover)
      if (recover) {
        expect(resumed.ghCalls).toContain("pr create --head orc/test")
        expect(reviewInputs.length).toBeGreaterThan(0)
        for (const { prompt, diff } of reviewInputs) {
          expect(prompt.split("\n")).toEqual(expect.arrayContaining(["fix-3.txt", "fix-4.txt", "fix-5.txt"]))
          expect(prompt).not.toContain("main-update.txt")
          for (const name of ["fix-3", "fix-4", "fix-5"]) expect(diff).toContain("b/" + name + ".txt")
          expect(diff).not.toContain("main-update.txt")
        }
      } else {
        expect(resumed.ghCalls).not.toContain("pr create")
        expect(resumed.report.endReason).toContain("still failed after 3 fix attempts")
      }
    })
  }, 60_000)
})
