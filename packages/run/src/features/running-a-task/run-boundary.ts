import type { Database } from "bun:sqlite"
import { Effect, Option, Schema, type FileSystem, type Path } from "effect"
import { AttemptV1 } from "../../shared/dispatch-contract/index"
import { historyFailure, recordSignal, runBoundarySignalName, runsForBranch, sqlite, stepIdFor, stepsForRun, type RunRecord } from "../../entities/run-history/index"
import { orcCompletionLine, sessionPrintedSignal } from "../../entities/agent/index"
import { OrcRunError, withFileClaim } from "../../shared/lib/index"
import { readFailure } from "../../shared/config/index"
import { runGit } from "../../shared/process/index"
import type { RunTaskInput } from "./run-folders"
import type { HistoryRun } from "./run-record"

type RunGit = Pick<HistoryRun, "spawner" | "git" | "projectDir" | "branch">
type RunFiles = { readonly fs: FileSystem.FileSystem; readonly path: Path.Path }

const Step = Schema.Struct({
  name: Schema.Literals(["prepare", "implement", "fix", "checks", "review", "rebase", "pr"]),
  attempt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
})
export type Step = typeof Step.Type

const label = ({ name, attempt }: Step) => name + " step " + attempt.toString()

const Snapshot = Schema.Struct({
  head: Schema.NonEmptyString,
  changes: Schema.NullOr(Schema.NonEmptyString)
})
type Snapshot = typeof Snapshot.Type

const Inputs = Schema.Struct({ task: Schema.NonEmptyString, instructions: Schema.NullOr(Schema.NonEmptyString) })
type Inputs = typeof Inputs.Type

const BoundaryFields = {
  attemptId: AttemptV1.fields.attemptId,
  copy: Schema.NonEmptyString,
  inputs: Inputs,
  step: Step
}
const Boundary = Schema.Union([
  Schema.Struct({ ...BoundaryFields, state: Schema.Literal("started"), input: Snapshot }),
  Schema.Struct({ ...BoundaryFields, state: Schema.Literal("recorded"), output: Snapshot })
])
type Boundary = typeof Boundary.Type
type RecordedBoundary = Extract<Boundary, { readonly state: "recorded" }>

const decodeBoundary = Schema.decodeUnknownEffect(Schema.Struct({ value: Schema.fromJsonString(Boundary) }))
const refuse = (message: string) => new OrcRunError({ message: "orc: " + message })

const digest = (text: string | Uint8Array) => new Bun.CryptoHasher("sha256").update(text).digest("hex")

const gitRead = Effect.fnUntraced(function*(run: RunGit, cwd: string, args: ReadonlyArray<string>) {
  const result = yield* runGit(run.spawner, run.git, ["--no-optional-locks", ...args], cwd)
  if (result.exitCode !== 0) return yield* refuse("cannot read git " + args[0] + " in " + cwd + ": " + result.stderr.trim())
  return result.stdout
})

export const withRunClaim = <A, R>(lock: string, subject: string, use: Effect.Effect<A, OrcRunError, R>): Effect.Effect<A, OrcRunError, R | FileSystem.FileSystem | Path.Path> =>
  withFileClaim(lock, use).pipe(
    Effect.catchTag("PlatformError", (cause) => Effect.fail(refuse("cannot lock " + subject + ": " + cause.message))),
    Effect.flatMap(Option.match({
      onNone: () => Effect.fail(refuse(subject + " is already in use by another orc run")),
      onSome: Effect.succeed
    }))
  )

export const branchRunLock = Effect.fnUntraced(function*(run: RunGit, path: Path.Path) {
  const common = yield* gitRead(run, run.projectDir, ["rev-parse", "--path-format=absolute", "--git-common-dir"])
  return path.join(common.trimEnd(), "orc-run-" + digest(run.branch) + ".lock")
})

const BranchHome = Schema.fromJsonString(Schema.Struct({ home: Schema.NonEmptyString }))
const decodeBranchHome = Schema.decodeUnknownEffect(BranchHome)

export const claimBranchHome = Effect.fnUntraced(function*(run: RunGit, fs: FileSystem.FileSystem, lock: string, home: string) {
  const owner = yield* fs.readFileString(lock + ".owner").pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)),
    Effect.mapError((cause) => refuse("cannot read the branch owner: " + cause.message))
  )
  const realHome = yield* fs.realPath(home).pipe(Effect.mapError((cause) => refuse("cannot resolve the run home: " + cause.message)))
  if (owner !== null) {
    const saved = yield* decodeBranchHome(owner).pipe(Effect.mapError(() => refuse("cannot verify the branch owner")))
    if (saved.home === realHome) return
    if ((yield* branchHead(run)) !== null) {
      return yield* refuse("the branch belongs to another orc home at " + saved.home + "; owner file: " + lock + ".owner")
    }
  }
  yield* fs.writeFileString(lock + ".owner", JSON.stringify({ home: realHome }), { mode: 0o600 }).pipe(
    Effect.mapError((cause) => refuse("cannot save the branch owner: " + cause.message))
  )
})

const copyOf = Effect.fnUntraced(function*(run: RunGit & RunFiles) {
  const listed = yield* gitRead(run, run.projectDir, ["worktree", "list", "--porcelain", "-z"])
  const paths: Array<string> = []
  for (const block of listed.split("\0\0")) {
    const [dir, ...fields] = block.split("\0")
    if (!dir.startsWith("worktree ") || !fields.includes("branch refs/heads/" + run.branch)) continue
    const copy = dir.slice(9)
    if (fields.some((field) => field === "prunable" || field.startsWith("prunable "))) {
      const exists = yield* run.fs.exists(copy).pipe(Effect.mapError((cause) => refuse("cannot inspect the copy at " + copy + ": " + cause.message)))
      if (!exists) continue
    }
    paths.push(copy)
  }
  if (paths.length > 1) return yield* refuse("more than one copy holds branch " + run.branch)
  return paths.at(0) ?? null
})

const readInput = Effect.fnUntraced(function*(fs: FileSystem.FileSystem, file: string) {
  return yield* fs.readFile(file).pipe(Effect.map(digest), Effect.mapError((cause) => refuse("cannot read " + file + ": " + cause.message)))
})

const readTextInput = Effect.fnUntraced(function*(fs: FileSystem.FileSystem, file: string, what = "") {
  return yield* fs.readFileString(file).pipe(Effect.map(digest), Effect.mapError((cause) => refuse("cannot read " + what + file + ": " + readFailure(cause))))
})

export const runInputs = Effect.fnUntraced(function*(fs: FileSystem.FileSystem, task: RunTaskInput, instructions: string | null): Effect.fn.Return<Inputs, OrcRunError> {
  return { task: typeof task === "string" ? yield* readTextInput(fs, task, "the task file ") : digest(task.text), instructions: instructions === null ? null : yield* readTextInput(fs, instructions) }
})

const sameInputs = (left: Inputs, right: Inputs) => left.task === right.task && left.instructions === right.instructions
const sameSnapshot = (left: Snapshot, right: Snapshot) => left.head === right.head && left.changes === right.changes

const snapshot = Effect.fnUntraced(function*(run: RunGit & RunFiles, copy: string): Effect.fn.Return<Snapshot, OrcRunError> {
  const git = (args: ReadonlyArray<string>) => gitRead(run, copy, args)
  const ref = yield* git(["symbolic-ref", "HEAD"])
  if (ref.trimEnd() !== "refs/heads/" + run.branch) return yield* refuse("the copy at " + copy + " is no longer on " + run.branch)
  const head = (yield* git(["rev-parse", "--verify", "HEAD"])).trimEnd()
  const operations = yield* git(["rev-parse", "--path-format=absolute",
    "--git-path", "rebase-merge", "--git-path", "rebase-apply", "--git-path", "MERGE_HEAD",
    "--git-path", "CHERRY_PICK_HEAD", "--git-path", "REVERT_HEAD", "--git-path", "sequencer"])
  for (const file of operations.trimEnd().split("\n")) {
    const active = yield* run.fs.exists(file).pipe(Effect.mapError((cause) => refuse("cannot inspect the Git operation: " + cause.message)))
    if (active) return yield* refuse("the copy at " + copy + " has an unfinished Git operation")
  }
  const status = yield* git(["status", "--porcelain=v2", "-z", "--untracked-files=all", "--ignore-submodules=none"])
  if (status === "") return { head, changes: null }
  if (status.split("\0").some((entry) => /^[12u] \S+ S.(?:M.|.U)/.test(entry))) {
    return yield* refuse("cannot verify uncommitted changes in a submodule of " + copy)
  }

  const diff = ["diff", "--binary", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none"]
  const staged = yield* git([...diff, "--cached", "HEAD", "--"])
  const unstaged = yield* git([...diff, "--"])
  const untracked = yield* git(["ls-files", "-z", "--others", "--exclude-standard"])
  const files = yield* Effect.forEach(untracked.split("\0").filter(Boolean), (file) =>
    Effect.gen(function*() {
      const full = run.path.join(copy, file)
      const info = yield* run.fs.lstat(full).pipe(Effect.mapError((cause) => refuse("cannot inspect " + full + ": " + cause.message)))
      if (info.type === "SymbolicLink") {
        const target = yield* run.fs.readLink(full).pipe(Effect.mapError((cause) => refuse("cannot read the link " + full + ": " + cause.message)))
        return { file, target }
      }
      if (info.type !== "File") return yield* refuse("cannot verify the untracked path " + full)
      return { file, mode: info.mode, digest: yield* readInput(run.fs, full) }
    }))
  return { head, changes: digest(JSON.stringify({ status, staged, unstaged, files })) }
})

const readBoundary = Effect.fnUntraced(function*(db: Database, attemptId: string) {
  const row = yield* sqlite(() => db.query(
    "SELECT signals.value FROM steps JOIN signals ON signals.step_id = steps.id WHERE steps.run_id = ? AND signals.name = ? ORDER BY signals.id DESC LIMIT 1"
  ).get(attemptId, runBoundarySignalName)).pipe(Effect.mapError((cause) => historyFailure("read the run boundary in", cause)))
  if (row === null) return null
  const { value } = yield* decodeBoundary(row).pipe(Effect.mapError((cause) => historyFailure("decode the run boundary in", cause)))
  if (value.attemptId !== attemptId) return yield* refuse("the saved boundary belongs to another attempt, not " + attemptId)
  return value
})

const interrupted = Effect.fnUntraced(function*(db: Database, run: RunGit & RunFiles, prior: RunRecord, step: Step, copy: string | null, input: Snapshot | null) {
  const steps = yield* stepsForRun(db, prior.id).pipe(Effect.mapError((cause) => historyFailure("read the stopped step in", cause)))
  const file = steps.findLast((saved) => saved.name === step.name && saved.attempt === step.attempt)?.piSessionFile ?? null
  const session = file === null ? null : yield* run.fs.readFileString(file).pipe(Effect.catchTag("PlatformError", () => Effect.succeed(null)))
  const sessionState = session === null ? "no recorded session is readable"
    : sessionPrintedSignal(session, orcCompletionLine) ? "the session contains ORC_COMPLETE but no result was recorded"
    : "the recorded session has no final ORC_COMPLETE"
  const seen = copy === null ? null : yield* snapshot(run, copy).pipe(Effect.option)
  const current = seen === null ? null : Option.getOrNull(seen)
  const copyState = current === null ? "the copy cannot be verified"
    : current.changes !== null ? "the copy has uncommitted changes"
    : input !== null && input.head !== current.head ? "the copy has a different commit"
    : "the copy is clean"
  return yield* refuse("cannot resume " + prior.id + ": " + label(step) + " has no recorded result (" + copyState + "; " + sessionState + "). Inspect the run and its copy. Start a new attempt with orc run <task-file> --branch <new-branch>.")
})

const branchHead = Effect.fnUntraced(function*(run: RunGit) {
  const branch = yield* runGit(run.spawner, run.git, ["rev-parse", "--verify", "--quiet", "refs/heads/" + run.branch], run.projectDir)
  if (branch.exitCode === 0) return branch.stdout.trimEnd()
  if (branch.exitCode === 1) return null
  return yield* refuse("cannot read branch " + run.branch + ": " + branch.stderr.trim())
})

const legacyMismatch = (prior: RunRecord, detail: string) =>
  refuse("cannot resume " + prior.id + ": " + detail + ". Start the task again as a fresh attempt: orc run <task-file> --branch <new-branch>.")

const legacyCommits = Effect.fnUntraced(function*(db: Database, fs: FileSystem.FileSystem, prior: RunRecord) {
  const attempts = yield* runsForBranch(db, prior.project, prior.branch).pipe(
    Effect.mapError((cause) => historyFailure("read earlier attempts in", cause))
  )
  const from = attempts.findIndex((attempt) => attempt.id === prior.id)
  if (from < 0) return []
  for (const attempt of attempts.slice(from)) {
    if (attempt.kind !== "ship") continue
    const row = yield* sqlite(() => db.query(
      "SELECT evidence.path FROM steps JOIN evidence ON evidence.step_id = steps.id WHERE steps.run_id = ? AND evidence.direction = 'out' AND evidence.kind = 'evidence' ORDER BY evidence.id DESC LIMIT 1"
    ).get(attempt.id)).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.NullOr(Schema.Struct({ path: Schema.String })))),
      Effect.mapError((cause) => historyFailure("read the legacy evidence in", cause))
    )
    if (row === null) continue
    const evidence = yield* fs.readFileString(row.path).pipe(
      Effect.mapError(() => legacyMismatch(prior, "cannot read the legacy evidence at " + row.path))
    )
    const lines = evidence.split("\n")
    const header = lines.indexOf("Commits on " + prior.branch + ".")
    if (header === -1) continue
    const commits: Array<string> = []
    for (const line of lines.slice(header + 1)) {
      const sha = /^([0-9a-f]{40}|[0-9a-f]{64}) /.exec(line)?.[1]
      if (sha === undefined) break
      commits.push(sha)
    }
    if (commits.length > 0) return commits
  }
  return []
})

const stepOf = (saved: { readonly name: string; readonly attempt: number }, message: string) =>
  Schema.decodeUnknownEffect(Step)({ name: saved.name, attempt: saved.attempt }).pipe(Effect.mapError(() => refuse(message)))

const legacyRecordedHead = Effect.fnUntraced(function*(db: Database, run: RunGit & RunFiles, prior: RunRecord, inputs: Inputs) {
  const instructions = run.path.join(run.path.dirname(prior.taskFile), "session", "instructions.md")
  const hasInstructions = yield* run.fs.exists(instructions).pipe(Effect.mapError((cause) => refuse("cannot inspect the saved instructions: " + cause.message)))
  const savedInputs = yield* runInputs(run.fs, prior.taskFile, hasInstructions ? instructions : null)
  if (!sameInputs(savedInputs, inputs)) return yield* legacyMismatch(prior, "the task or instructions differ from the recorded input")
  const commits = yield* legacyCommits(db, run.fs, prior)
  if (commits.length === 0) return yield* legacyMismatch(prior, "the branch has no durable commit evidence")
  const heads = yield* gitRead(run, run.projectDir, ["merge-base", "--independent", ...commits])
  const recorded = heads.trim().split("\n")
  const head = recorded.at(0)
  if (recorded.length !== 1 || head === undefined) return yield* legacyMismatch(prior, "the recorded commits have no single result")
  return head
})

const verifyLegacyStep = Effect.fnUntraced(function*(db: Database, run: RunGit & RunFiles, prior: RunRecord, inputs: Inputs, step: Step) {
  const head = yield* legacyRecordedHead(db, run, prior, inputs)
  const existing = yield* copyOf(run)
  if (existing !== null && existing !== prior.worktree) return yield* legacyMismatch(prior, "the branch copy does not belong to this attempt")
  const output = existing === null
    ? { head: yield* branchHead(run), changes: null }
    : yield* snapshot(run, existing)
  if (output.head !== head) return yield* legacyMismatch(prior, "the branch head differs from the last recorded commit " + head)
  if (output.changes !== null) return yield* legacyMismatch(prior, "the copy has uncommitted changes")
  if (prior.worktree === null) return yield* legacyMismatch(prior, "the attempt has no recorded copy")
  const verified = { head, changes: null } satisfies Snapshot
  yield* saveBoundary(db, { attemptId: prior.id, copy: prior.worktree, inputs, step, state: "recorded", output: verified })
  return { ...verified, step }
})

const verifyUnrecorded = Effect.fnUntraced(function*(db: Database, run: RunGit & RunFiles, prior: RunRecord, inputs: Inputs) {
  const steps = yield* stepsForRun(db, prior.id).pipe(Effect.mapError((cause) => historyFailure("read prior steps in", cause)))
  const running = steps.findLast((step) => step.status === "running")
  if (running !== undefined) {
    const step = yield* stepOf(running, "cannot resume " + prior.id + ": " + running.name + " step " + running.attempt.toString() + " has no recorded result")
    return yield* interrupted(db, run, prior, step, prior.worktree, null)
  }
  const last = steps.at(-1)
  if (last !== undefined) {
    const step = yield* stepOf(last, "cannot verify the last step of " + prior.id)
    return yield* verifyLegacyStep(db, run, prior, inputs, step)
  }
  const existing = yield* copyOf(run)
  if (existing !== null && existing !== prior.worktree) {
    return yield* refuse("the copy at " + existing + " does not belong to attempt " + prior.id)
  }
  return null
})

const verifyRecorded = Effect.fnUntraced(function*(run: RunGit & RunFiles, prior: RunRecord, boundary: RecordedBoundary, inputs: Inputs) {
  if (!sameInputs(boundary.inputs, inputs)) {
    return yield* refuse("cannot resume " + prior.id + ": the task or instructions changed since " + label(boundary.step))
  }
  const copy = yield* copyOf(run)
  const held = copy === null
    ? boundary.output.changes === null && (yield* branchHead(run)) === boundary.output.head
    : copy === boundary.copy && Option.exists(yield* snapshot(run, copy).pipe(Effect.option), (checked) => sameSnapshot(checked, boundary.output))
  if (!held) return yield* refuse("cannot resume " + prior.id + ": the copy or commit no longer matches the result of " + label(boundary.step))
  return { ...boundary.output, step: boundary.step }
})

export const verifyRunBoundary = Effect.fnUntraced(function*(db: Database, run: RunGit & RunFiles, prior: RunRecord | null, inputs: Inputs) {
  if (prior === null || prior.kind !== "ship") return null
  const boundary = yield* readBoundary(db, prior.id)
  if (boundary === null) return yield* verifyUnrecorded(db, run, prior, inputs)
  if (boundary.copy !== prior.worktree) return yield* refuse("the saved copy does not belong to attempt " + prior.id)
  if (boundary.state === "started") return yield* interrupted(db, run, prior, boundary.step, boundary.copy, boundary.input)
  return yield* verifyRecorded(run, prior, boundary, inputs)
})

const saveBoundary = Effect.fnUntraced(function*(db: Database, boundary: Boundary) {
  const stepId = yield* stepIdFor(db, boundary.attemptId, "implement", 1).pipe(Effect.mapError((cause) => historyFailure("read the run boundary owner in", cause)))
  if (stepId === null) return yield* refuse("no implement step owns the run boundary for " + boundary.attemptId)
  yield* recordSignal(db, { stepId, name: runBoundarySignalName, value: JSON.stringify(boundary) }).pipe(Effect.mapError((cause) => historyFailure("save the run boundary in", cause)))
})

export interface RunBoundaries {
  readonly initial: (prior: Snapshot | null) => Effect.Effect<string, OrcRunError>
  readonly start: (step: Step) => Effect.Effect<void, OrcRunError>
  readonly publicationStart: Effect.Effect<void>
  readonly done: (step: Step) => Effect.Effect<void, OrcRunError>
  readonly failed: Effect.Effect<void, OrcRunError>
  readonly canClose: Effect.Effect<boolean, OrcRunError>
  readonly prepare: (work: Effect.Effect<void, OrcRunError>, prior: Snapshot | null) => Effect.Effect<void, OrcRunError>
}

export const runBoundaries = (db: Database, run: HistoryRun, inputs: Inputs): RunBoundaries => {
  const owner = { attemptId: run.runId, copy: run.worktreeDir, inputs }
  const current = snapshot(run, run.worktreeDir)
  let expected: Snapshot | null = null
  let publishing = false
  const record = (step: Step, output: Snapshot) =>
    saveBoundary(db, { ...owner, step, state: "recorded", output }).pipe(Effect.tap(() => Effect.sync(() => { expected = output })))
  const start = (step: Step) => Effect.gen(function*() {
    const input = yield* current
    if (expected !== null && !sameSnapshot(expected, input)) return yield* refuse("the copy changed before " + label(step))
    yield* saveBoundary(db, { ...owner, step, state: "started", input })
    publishing = false
    return input
  })
  return {
    initial: (prior: Snapshot | null) => Effect.gen(function*() {
      const output = yield* current
      if (prior !== null && !sameSnapshot(prior, output)) return yield* refuse("the copy changed before prepare step 1")
      expected = output
      return JSON.stringify({ ...owner, step: { name: "prepare", attempt: 1 }, state: "recorded", output } satisfies Boundary)
    }),
    start: (step: Step) => start(step).pipe(Effect.asVoid),
    publicationStart: Effect.sync(() => { publishing = true }),
    done: (step: Step) => Effect.gen(function*() {
      const output = yield* current
      yield* record(step, output)
    }),
    failed: Effect.gen(function*() {
      const saved = yield* readBoundary(db, run.runId)
      if (saved?.state !== "started" || publishing) return
      const output = yield* current
      if (sameSnapshot(saved.input, output)) yield* record(saved.step, output)
    }),
    canClose: readBoundary(db, run.runId).pipe(
      Effect.flatMap((boundary) => boundary?.state === "recorded"
        ? current.pipe(Effect.map((seen) => sameSnapshot(seen, boundary.output)), Effect.catchTag("OrcRunError", () => Effect.succeed(false)))
        : Effect.succeed(false))
    ),
    prepare: (work: Effect.Effect<void, OrcRunError>, prior: Snapshot | null) => Effect.gen(function*() {
      const step: Step = { name: "prepare", attempt: 1 }
      const input = yield* start(step)
      const saved = yield* runInputs(run.fs, run.taskPath, run.instructions)
      const agentTask = yield* readTextInput(run.fs, run.path.join(run.piSessionDir, "task.md"))
      if (!sameInputs(saved, inputs) || agentTask !== inputs.task) return yield* refuse("the task or instructions changed before " + label(step))
      yield* work
      const output = yield* current
      if (prior !== null && !sameSnapshot(input, output)) return yield* refuse(label(step) + " changed the saved checkout")
      yield* record(step, output)
    })
  }
}
