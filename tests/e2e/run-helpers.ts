import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect, FileSystem, Path } from "effect"
import { ChildProcessSpawner } from "effect/process"
import type { AgentFile } from "../../packages/run/src/entities/agent/index"
import type { OpenQuestion, QuestionAnswer } from "../../packages/run/src/entities/review-gate/index"
import { subprocessPullRequestOpener } from "../../packages/run/src/entities/pull-request/direct-pr"
import { hostGitShim } from "../../packages/run/src/shared/sandbox/host"
import { readOrcConfig } from "../../packages/run/src/shared/config/index"
import { askSetupFor, orcCompletionLine } from "../../packages/run/src/entities/agent/index"
import { runWithHistory } from "../../packages/run/src/features/running-a-task/run"
import { fixedReviewers } from "../../packages/run/src/features/running-a-task/run-deliverer"
import type { ReviewTurns } from "../../packages/run/src/features/running-a-task/run-ops"
import type { OrcRunReport, RunDeliverer } from "../../packages/run/src/features/running-a-task/run-record"
import { listRuns, openDatabase, openQuestionsForRun, type RunRecord } from "../../packages/run/src/entities/run-history/index"
import { readRunMetrics } from "../../packages/run/src/features/seeing-runs/index"
import { fixtureDelivery } from "../lib/fixture-delivery"
import { type FakeAgent, type FakeCheck, fakeOps } from "../lib/fake-ops"

export const git = (dir: string, args: ReadonlyArray<string>): string => {
  const result = Bun.spawnSync(["git", ...args], { cwd: dir })
  if (result.exitCode !== 0) {
    throw new Error("the git fixture failed: git " + args.join(" "))
  }
  return result.stdout.toString().trim()
}

export const seedRepo = async (dir: string): Promise<void> => {
  git(dir, ["init", "-q"])
  git(dir, ["config", "user.name", "orc test"])
  git(dir, ["config", "user.email", "orc@test.invalid"])
  await writeFile(join(dir, "seed.txt"), "seed\n")
  git(dir, ["add", "seed.txt"])
  git(dir, ["commit", "-qm", "seed"])
}

export const withRepo = async (use: (dir: string) => Promise<void>): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), "orc-run-unit-"))
  try {
    await seedRepo(dir)
    await use(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export const recordedMetrics = (home: string): Promise<Effect.Success<ReturnType<typeof readRunMetrics>>> =>
  Effect.runPromise(Effect.acquireUseRelease(openDatabase(home), readRunMetrics, (db) => Effect.sync(() => db.close())).pipe(Effect.provide(BunServices.layer)))

export const withHome = async (use: (home: string) => Promise<void>): Promise<void> => {
  const home = await mkdtemp(join(tmpdir(), "orc-run-home-"))
  try {
    await use(home)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

export const withOrigin = async (dir: string, use: (origin: string) => Promise<void>): Promise<void> => {
  const origin = await mkdtemp(join(tmpdir(), "orc-origin-"))
  try {
    addOrigin(dir, origin)
    await use(origin)
  } finally {
    await rm(origin, { recursive: true, force: true })
  }
}

export const addOrigin = (dir: string, origin: string): void => {
  git(origin, ["init", "-q", "--bare"])
  git(dir, ["remote", "add", "origin", origin])
}

export const pushBase = (dir: string): string => {
  const baseBranch = git(dir, ["branch", "--show-current"])
  git(dir, ["push", "-u", "origin", baseBranch])
  git(dir, ["remote", "set-head", "origin", baseBranch])
  return baseBranch
}

export const withPushedBase = (dir: string, use: (origin: string) => Promise<void>): Promise<void> =>
  withOrigin(dir, async (origin) => {
    pushBase(dir)
    await use(origin)
  })

const implementer: AgentFile = {
  kind: "implementer",
  model: "acme/coder",
  thinking: "high",
  tools: ["read", "bash"],
  body: "Do the task.",
  path: "bundled/implementer.md",
  source: "bundled"
}

const sessionId = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"
const prompt = "Read the task. When the work is committed on this branch, print " + orcCompletionLine + " on its own line and stop."

const entry = (message: Record<string, unknown>): string => JSON.stringify({ type: "message", message })

export const sessionEnding = (final: Record<string, unknown>): string =>
  [
    JSON.stringify({ type: "session", version: 3, id: sessionId, timestamp: "2026-10-19T10:00:00.000Z", cwd: "/sandbox/repo" }),
    entry({ role: "user", content: [{ type: "text", text: prompt }] }),
    entry({
      role: "assistant",
      content: [{ type: "text", text: "Plan, then print\n" + orcCompletionLine }, { type: "toolCall", id: "call_1", name: "bash", arguments: { command: "git commit -am work" } }],
      stopReason: "toolUse",
      usage: { input: 100, output: 20 }
    }),
    entry({ role: "toolResult", toolCallId: "call_1", toolName: "bash", content: [{ type: "text", text: "[orc/test 1a2b3c4] work" }], isError: false }),
    entry(final)
  ].join("\n") + "\n"

export const providerErrorEchoingPrompt = { role: "assistant", content: [], stopReason: "error", errorMessage: "400 invalid request: " + prompt, usage: { input: 0, output: 0 } }

export const cleanFinish = { role: "assistant", content: [{ type: "text", text: "Committed.\n" + orcCompletionLine }], stopReason: "stop", rawStopReason: "completed", usage: { input: 50, output: 5 } }

export const commitOnBranch = async (dir: string, branch: string): Promise<string> => {
  git(dir, ["checkout", "-q", "-b", branch])
  await writeFile(join(dir, "work.txt"), "work\n")
  git(dir, ["add", "work.txt"])
  git(dir, ["commit", "-qm", "work"])
  const sha = git(dir, ["rev-parse", "HEAD"])
  git(dir, ["checkout", "-q", "-"])
  return sha
}

export interface StepOutcome {
  readonly report: OrcRunReport
  readonly run: RunRecord | undefined
  readonly steps: unknown
  readonly signals: unknown
  readonly runSignals: unknown
  readonly evidence: string
  readonly stepAgents: unknown
}

export interface RunFacts {
  readonly branch: string
  readonly machine: string | null
  readonly worktreeDir?: string | undefined
  readonly implementerModel?: string | undefined
  readonly fixerModel?: string | undefined
}

const handRunFacts: RunFacts = { branch: "orc/test", machine: null }

const unexpectedChecks: FakeCheck = async () => {
  throw new Error("checks ran before implement completed")
}

export const ghPrLink = "https://github.com/o/r/pull/9"

const stubGh = async (forgeBodyFile?: string) => {
  const dir = await mkdtemp(join(tmpdir(), "orc-gh-stub-"))
  const calls = join(dir, "calls")
  const body = forgeBodyFile ?? join(dir, "body.md")
  await writeFile(calls, "")
  const script = [
    "#!" + process.execPath,
    'import { appendFileSync, copyFileSync, existsSync, readFileSync } from "node:fs"',
    "const args = process.argv.slice(2)",
    "const body = " + JSON.stringify(body),
    "const url = " + JSON.stringify(ghPrLink),
    'appendFileSync(' + JSON.stringify(calls) + ', args.join(" ") + "\\n")',
    'switch (args.slice(0, 2).join(" ")) {',
    '  case "pr list": if (existsSync(body)) console.log(url); break',
    '  case "pr create": copyFileSync(args[args.indexOf("--body-file") + 1], body); console.log(url); break',
    '  case "pr view": console.log(JSON.stringify({ body: readFileSync(body, "utf8") })); break',
    '  case "pr edit": copyFileSync(args[args.indexOf("--body-file") + 1], body); break',
    '  default: console.error("unexpected gh call"); process.exitCode = 1',
    '}'
  ].join("\n") + "\n"
  await writeFile(join(dir, "gh"), script)
  await chmod(join(dir, "gh"), 0o755)
  return { dir, calls, body: async () => await Bun.file(body).exists() ? Bun.file(body).text() : null }
}

type ForgeOutcome = StepOutcome & { readonly ghCalls: string; readonly ghBody: string | null }

const fixtureGit: typeof hostGitShim = (fs, path, realGit) =>
  Effect.gen(function*() {
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "orc-fixture-git-" })
    const link = path.join(dir, "git")
    yield* fs.symlink(realGit, link)
    return link
  })

type DelivererFor = (spawner: ChildProcessSpawner.ChildProcessSpawner["Service"], hostGit: string, pathEnv: string, dir: string) => RunDeliverer

const withEmptyReview = (agent: FakeAgent): FakeAgent => async (request, sessionsDir) => {
  if (request.agent.kind !== "reviewer") return agent(request, sessionsDir)
  const file = join(sessionsDir, request.logFile + ".jsonl")
  await writeFile(file, JSON.stringify({ type: "message", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "[]" }] } }) + "\n")
  return { sessionFile: file, commits: [] }
}

export const runStep = (dir: string, home: string, sandbox: FakeAgent, execCheck: FakeCheck = unexpectedChecks): Promise<StepOutcome> =>
  runStepWith(dir, home, withEmptyReview(sandbox), execCheck, [], hostGitShim, () => fixtureDelivery, "")

export const runStepAs = (dir: string, home: string, sandbox: FakeAgent, facts: RunFacts): Promise<StepOutcome> =>
  runStepWith(dir, home, withEmptyReview(sandbox), unexpectedChecks, [], hostGitShim, () => fixtureDelivery, "", facts)

export const runDirectPrStep = async (dir: string, home: string, sandbox: FakeAgent, execCheck: FakeCheck, reviewers: ReviewTurns = fixedReviewers(reviewer), facts: Pick<RunFacts, "implementerModel"> & { readonly forgeBodyFile?: string } = {}): Promise<ForgeOutcome> => {
  const gh = await stubGh(facts.forgeBodyFile)
  try {
    const outcome = await runStepWith(dir, home, sandbox, execCheck, [], fixtureGit, (spawner, hostGit, pathEnv, worktreeDir) =>
      ({ kind: "direct-PR", opener: subprocessPullRequestOpener({ spawner, git: hostGit, gh: "gh", pathEnv, worktreeDir, branch: "orc/test" }), reviewers }), gh.dir + ":", { ...handRunFacts, ...facts })
    return { ...outcome, ghCalls: await Bun.file(gh.calls).text(), ghBody: await gh.body() }
  } finally {
    await rm(gh.dir, { recursive: true, force: true })
  }
}

export const runOrcDeliveryStep = async (dir: string, home: string, sandbox: FakeAgent, execCheck: FakeCheck, reviewers: ReviewTurns = fixedReviewers(reviewer), options: Pick<RunFacts, "worktreeDir" | "implementerModel" | "fixerModel"> & { readonly resumeRun?: string; readonly runId?: string; readonly answers?: ReadonlyArray<QuestionAnswer>; readonly forgeBodyFile?: string } = {}): Promise<ForgeOutcome> => {
  const config = await Effect.runPromise(readOrcConfig(home).pipe(Effect.provide(BunServices.layer)))
  const gh = await stubGh(options.forgeBodyFile)
  try {
    const outcome = await runStepWith(dir, home, sandbox, execCheck, options.answers ?? [], fixtureGit, (spawner, hostGit, pathEnv, worktreeDir) =>
      ({ kind: "orc", opener: subprocessPullRequestOpener({ spawner, git: hostGit, gh: "gh", pathEnv, worktreeDir: options.worktreeDir ?? worktreeDir, branch: "orc/test" }), reviewers, maxFixRounds: config.review.maxFixRounds }), gh.dir + ":", { ...handRunFacts, ...options }, options.resumeRun === undefined ? null : { runId: options.runId ?? "step-run-2", resumeRun: options.resumeRun })
    return { ...outcome, ghCalls: await Bun.file(gh.calls).text(), ghBody: await gh.body() }
  } finally {
    await rm(gh.dir, { recursive: true, force: true })
  }
}

export const runDirectPrResume = async (dir: string, home: string, sandbox: FakeAgent, execCheck: FakeCheck, answers: ReadonlyArray<QuestionAnswer>, forgeBodyFile?: string): Promise<ForgeOutcome> => {
  const gh = await stubGh(forgeBodyFile)
  try {
    const outcome = await runStepWith(dir, home, sandbox, execCheck, answers, fixtureGit, (spawner, hostGit, pathEnv, worktreeDir) =>
      ({ kind: "direct-PR", opener: subprocessPullRequestOpener({ spawner, git: hostGit, gh: "gh", pathEnv, worktreeDir, branch: "orc/test" }), reviewers: fixedReviewers(reviewer) }), gh.dir + ":", handRunFacts, { runId: "step-run-2", resumeRun: "step-run-1" })
    return { ...outcome, ghCalls: await Bun.file(gh.calls).text(), ghBody: await gh.body() }
  } finally {
    await rm(gh.dir, { recursive: true, force: true })
  }
}

const runStepWith = (dir: string, home: string, sandbox: FakeAgent, execCheck: FakeCheck, answers: ReadonlyArray<QuestionAnswer>, prepareGit: typeof hostGitShim, deliver: DelivererFor, extraPath: string, facts: RunFacts = handRunFacts, resume: { readonly runId: string; readonly resumeRun: string } | null = null): Promise<StepOutcome> =>
  Effect.runPromise(
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const runId = resume?.runId ?? "step-run-1"
      const runDir = path.join(home, "runs", runId)
      yield* fs.makeDirectory(path.join(runDir, "sessions"), { recursive: true })
      yield* fs.makeDirectory(path.join(runDir, "session"), { recursive: true })
      yield* fs.writeFileString(path.join(runDir, "task.md"), "Do the thing.\n")
      const hostGit = yield* prepareGit(fs, path, Bun.which("git") ?? "git")
      return yield* Effect.acquireUseRelease(
        openDatabase(home),
        (db) =>
          Effect.gen(function*() {
            let priorOpen: ReadonlyArray<OpenQuestion> = []
            if (resume !== null) {
              priorOpen = yield* openQuestionsForRun(db, resume.resumeRun)
            }
            const report = yield* runWithHistory(db, {
              fs, path, spawner, git: hostGit, projectDir: dir, runId, runDir, resumeRun: resume?.resumeRun,
              piSessionDir: path.join(runDir, "session"), hostSessionsDir: path.join(runDir, "sessions"),
              taskPath: path.join(runDir, "task.md"), instructions: null, branch: facts.branch, sandbox: "nono", started: "2026-10-19T10:00:00.000Z",
              agent: { ...implementer, model: facts.implementerModel ?? implementer.model },
              fixer: { ...fixer, model: facts.fixerModel ?? fixer.model },
              asks: askSetupFor(runDir, path.join(runDir, "session"), 600, answers, priorOpen),
              worktreeDir: facts.worktreeDir ?? dir, machine: facts.machine,
              delivery: deliver(spawner, hostGit, extraPath + (process.env.PATH ?? ""), dir),
              answers
            }, fakeOps({ runAgent: sandbox, execCheck }, path.join(runDir, "sessions")))
            const runs = yield* listRuns(db)
            const steps = db.query("SELECT name, status FROM steps WHERE run_id = ?").all(runId)
            const signals = db.query("SELECT name, value FROM signals ORDER BY name").all()
            const runSignals = db.query("SELECT signals.name AS name, signals.value AS value FROM signals JOIN steps ON signals.step_id = steps.id WHERE steps.run_id = ? ORDER BY signals.id").all(runId)
            const stepAgents = db.query("SELECT name, model, thinking FROM steps WHERE run_id = ? ORDER BY id").all(runId)
            const evidence = yield* fs.readFileString(path.join(runDir, "implement-1.md"))
            return { report, run: runs.find((run) => run.id === runId), steps, signals, runSignals, evidence, stepAgents }
          }),
        (db) => Effect.sync(() => db.close())
      )
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer))
  )

const fixer: AgentFile = {
  kind: "fixer",
  model: "acme/coder",
  thinking: "high",
  tools: ["read", "bash"],
  body: "Fix the failure.",
  path: "bundled/fixer.md",
  source: "bundled"
}

export const reviewer: AgentFile = {
  kind: "reviewer",
  model: "acme/coder",
  thinking: "high",
  tools: ["read", "bash"],
  body: "Review the change.",
  path: "bundled/reviewer.md",
  source: "bundled"
}

const sessionFileName = "2026-10-19T10-00-00-000Z_" + sessionId + ".jsonl"

export const capturedSession = (home: string, jsonl: string): Promise<void> => {
  const dir = join(home, "runs", "step-run-1", "sessions")
  return mkdir(dir, { recursive: true }).then(() => writeFile(join(dir, sessionFileName), jsonl))
}

export const recordingKinds = (agent: FakeAgent, kinds: Array<string>): FakeAgent => (run, sessionsDir) => {
  kinds.push(run.agent.kind)
  return agent(run, sessionsDir)
}

export const sandboxResult = (sha: string): FakeAgent => async (_run, sessionsDir) => ({
  sessionId,
  sessionFile: join(sessionsDir, sessionFileName),
  commits: [{ sha }]
})

export const readyToCheck = async (dir: string, home: string): Promise<string> => {
  const sha = await commitOnBranch(dir, "orc/test")
  await capturedSession(home, sessionEnding(cleanFinish))
  await writeFile(join(dir, ".no-mistakes.yaml"), "commands:\n  lint: bun run lint\n")
  return sha
}
