import { Effect, FileSystem, Path } from "effect"
import { ChildProcessSpawner } from "effect/process"
import { OrcRunError } from "../../shared/lib/index"
import { runGit } from "../../shared/process/index"
import { taskCopyDir } from "./task-copy"

interface RunCopy {
  readonly project: string
  readonly branch: string
  readonly worktree: string | null
}

interface KeptCopy {
  readonly project: string
  readonly branch: string
  readonly dir: string
  readonly reason: string
}

interface Removal {
  readonly project: string
  readonly branch: string
  readonly tip: string
  readonly expected: string
  readonly worktree: string | null
}

const refuse = (detail: string) => new OrcRunError({ message: "orc runs cleanup: " + detail })

const gitIn = Effect.fnUntraced(function*(project: string, args: ReadonlyArray<string>, accepted: ReadonlyArray<number> = [0]) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const result = yield* runGit(spawner, "git", ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args], project)
  if (!accepted.includes(result.exitCode)) {
    return yield* refuse("git " + args[0] + " failed in " + project + ": " + result.stderr.trim())
  }
  return result
})

const listedWorktrees = Effect.fnUntraced(function*(project: string) {
  const result = yield* gitIn(project, ["worktree", "list", "--porcelain", "-z"])
  return result.stdout.split("\0\0").flatMap((entry, index) => {
    const [worktree, ...fields] = entry.split("\0")
    if (!worktree.startsWith("worktree ")) return []
    return [{
      dir: worktree.slice("worktree ".length),
      ref: fields.find((line) => line.startsWith("branch "))?.slice("branch ".length),
      primary: index === 0,
      locked: fields.some((line) => line === "locked" || line.startsWith("locked "))
    }]
  })
})

const localTip = Effect.fnUntraced(function*(project: string, branch: string) {
  const result = yield* gitIn(project, ["rev-parse", "--verify", "--quiet", "refs/heads/" + branch], [0, 1])
  return result.exitCode === 1 ? null : result.stdout.trim()
})

const keep = (dir: string, reason: string) => ({ kind: "keep", dir, reason }) as const

const removableCopy = Effect.fnUntraced(function*(project: string, branch: string, expected: string, protectedPaths: ReadonlySet<string>) {
  const path = yield* Path.Path
  const fs = yield* FileSystem.FileSystem
  const listed = yield* listedWorktrees(project)
  const checkedOut = listed.filter((entry) => entry.ref === "refs/heads/" + branch)
  const copy = listed.find((entry) => entry.dir === expected)
  if (copy === undefined) return checkedOut.length === 0 ? { kind: "branch" } as const : { kind: "skip" } as const
  if (copy.primary || protectedPaths.has(copy.dir)) return keep(copy.dir, "is a base checkout or the working directory")
  if (checkedOut.length !== 1 || checkedOut[0] !== copy) return keep(copy.dir, "is not the one checkout of " + branch)
  if (copy.locked) return keep(copy.dir, "is locked")
  const real = yield* fs.realPath(copy.dir).pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null))
  )
  if (real === null) {
    const entry = yield* fs.lstat(copy.dir).pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)))
    if (entry !== null) return yield* refuse("worktree is not a directory: " + copy.dir)
    return { kind: "copy", dir: copy.dir } as const
  }
  if (real !== copy.dir || [...protectedPaths].some((dir) => dir.startsWith(copy.dir + path.sep))) {
    return yield* refuse("worktree is a link or contains a protected checkout: " + copy.dir)
  }
  const status = yield* gitIn(copy.dir, ["status", "--porcelain", "--untracked-files=all"])
  if (status.stdout !== "") return keep(copy.dir, "has uncommitted changes or untracked files")
  return { kind: "copy", dir: copy.dir } as const
})

const orcBranch = /^orc\/[A-Za-z0-9][A-Za-z0-9_./-]*$/

export const copyKey = (project: string, branch: string): string => JSON.stringify([project, branch])

const recordedCopyDir = (path: Path.Path, home: string, run: RunCopy): string | null => {
  if (!path.isAbsolute(run.project) || !orcBranch.test(run.branch)) return null
  const expected = taskCopyDir(path, home, run.project, run.branch)
  const underHome = expected.startsWith(path.join(home, "worktrees") + path.sep)
  return underHome && (run.worktree === null || run.worktree === expected) ? expected : null
}

const isGitToplevel = Effect.fnUntraced(function*(project: string) {
  const fs = yield* FileSystem.FileSystem
  const real = yield* fs.realPath(project).pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null))
  )
  if (real !== project) return false
  const top = yield* gitIn(project, ["rev-parse", "--show-toplevel"], [0, 128])
  return top.exitCode === 0 && top.stdout.trimEnd() === project
})

export const cleanupCopies = Effect.fnUntraced(function*(home: string, runs: ReadonlyArray<RunCopy>, protectedPaths: ReadonlySet<string>) {
  const path = yield* Path.Path
  const seen = new Set<string>()
  const removals: Array<Removal> = []
  const kept: Array<KeptCopy> = []
  for (const run of runs) {
    const { project, branch } = run
    const expected = recordedCopyDir(path, home, run)
    if (expected === null) continue
    const key = copyKey(project, branch)
    if (seen.has(key)) continue
    seen.add(key)
    if (!(yield* isGitToplevel(project))) continue
    const tip = yield* localTip(project, branch)
    if (tip === null) continue
    const target = yield* removableCopy(project, branch, expected, protectedPaths)
    if (target.kind === "keep") {
      kept.push({ project, branch, dir: target.dir, reason: target.reason })
    } else if (target.kind !== "skip") {
      removals.push({ project, branch, tip, expected, worktree: target.kind === "copy" ? target.dir : null })
    }
  }
  return { removals, kept }
})

export const removeRunCopy = Effect.fnUntraced(function*(removal: Removal) {
  if ((yield* localTip(removal.project, removal.branch)) !== removal.tip) {
    return yield* refuse("local branch changed; run cleanup again: " + removal.branch + " in " + removal.project)
  }
  const current = yield* removableCopy(removal.project, removal.branch, removal.expected, new Set([removal.project]))
  if (current.kind === "keep" || current.kind === "skip" || (current.kind === "copy" ? current.dir : null) !== removal.worktree) {
    return yield* refuse("worktree changed; run cleanup again: " + removal.expected)
  }
  if (current.kind === "copy") {
    yield* gitIn(removal.project, ["worktree", "remove", "--", current.dir])
  }
  yield* gitIn(removal.project, ["branch", "-D", "--", removal.branch])
})
