import { expect, test } from "bun:test"
import { chmod, lstat, mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { Database } from "bun:sqlite"
import { bundlePath, ensureBundle } from "./bundle"

ensureBundle()

const stamp = "2026-11-27T10:01:09Z"
const runId = "20261127-100109-7767ce"
const branch = "orc/kelp-12"

const withHome = async (use: (home: string) => Promise<void>): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), "orc-cleanup-"))
  try {
    await use(await realpath(dir))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const put = async (file: string, text = "keep", mode = 0o644) => {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, text, { mode })
}

const fixture = async (home: string, cwd = home) => {
  const pueue = join(home, "bin", "pueue")
  const jobs = join(home, "jobs.json")
  await put(jobs, '{"tasks":{}}')
  await put(pueue, '#!/bin/sh\ncase "$*" in\n  "status --json") cat "$CLEANUP_JOBS" ;;\n  "group --json") echo \'{"orc":{}}\' ;;\n  add\\ *) echo 7 ;;\n  *) exit 9 ;;\nesac\n', 0o755)
  const spawn = async (args: ReadonlyArray<string>, input: string | null) => {
    const proc = Bun.spawn([process.execPath, bundlePath, ...args], {
      cwd, stdout: "pipe", stderr: "pipe", stdin: input === null ? "ignore" : new TextEncoder().encode(input),
      env: { ...process.env, HOME: home, ORC_HOME: home, CLEANUP_JOBS: jobs, PATH: dirname(pueue) + ":" + (process.env.PATH ?? "") }
    })
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    return { out, err, code }
  }
  return Object.assign((...args: ReadonlyArray<string>) => spawn(args, null), { withInput: (input: string, ...args: ReadonlyArray<string>) => spawn(args, input) })
}

const git = (cwd: string, ...args: ReadonlyArray<string>): string => {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString().trim()
}

const copyPath = (home: string, repo: string): string =>
  join(home, "worktrees", basename(repo) + "-" + new Bun.CryptoHasher("sha256").update(repo).digest("hex").slice(0, 8), branch)

const projectWithCopy = async (home: string): Promise<{ readonly repo: string; readonly copy: string }> => {
  const repo = join(home, "project")
  await put(join(repo, ".gitignore"), "build/\n")
  git(repo, "init", "-q", "-b", "main")
  git(repo, "add", ".gitignore")
  git(repo, "-c", "core.hooksPath=/dev/null", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "baseline")
  const copy = copyPath(home, repo)
  git(repo, "worktree", "add", "-qb", branch, copy)
  return { repo, copy }
}

const historyRows = (home: string): ReadonlyArray<unknown> => {
  const db = new Database(join(home, "orc.sqlite"), { readonly: true })
  try {
    return db.query("SELECT id, status FROM runs").all()
  } finally {
    db.close()
  }
}

const seedRun = (home: string, project: string, copy: string | null, status = "succeeded"): void => {
  const db = new Database(join(home, "orc.sqlite"))
  try {
    db.run("INSERT INTO runs (id, project, branch, task_file, status, started, worktree) VALUES (?, ?, ?, ?, ?, ?, ?)", [
      runId, project, branch, join(home, "runs", runId, "task.md"), status, stamp, copy
    ])
    db.run("INSERT INTO steps (id, run_id, name, status, started) VALUES (19, ?, 'implement', 'passed', ?)", [runId, stamp])
    db.run("INSERT INTO evidence (step_id, direction, path, kind) VALUES (19, 'out', ?, 'log')", [join(home, "runs", runId, "agent.log")])
    db.run("INSERT INTO signals (step_id, name, value) VALUES (19, 'example', '1')")
    db.run("INSERT INTO scores (step_id, score, scored_at) VALUES (19, 5, ?)", [stamp])
  } finally {
    db.close()
  }
}

const item = { kind: "run-died", task: "kelp-12", text: "Read the report", asked: stamp, owner: "user" }

const verifyEmptyHistory = (home: string): void => {
  const db = new Database(join(home, "orc.sqlite"), { readonly: true })
  try {
    for (const table of ["runs", "steps", "evidence", "signals", "scores"]) {
      expect(db.query("SELECT * FROM " + table).all()).toEqual([])
    }
  } finally {
    db.close()
  }
}

test("cleanup previews without deleting, then removes only Orc history, its copy, and its local branch", async () => {
  await withHome(async (home) => {
    const repo = join(home, "project")
    await mkdir(repo)
    git(repo, "init", "-q", "-b", "main")
    git(repo, "-c", "core.hooksPath=/dev/null", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "baseline", "--allow-empty")
    const copy = copyPath(home, repo)
    const other = join(home, "pool", "other")
    git(repo, "worktree", "add", "-qb", branch, copy)
    git(repo, "worktree", "add", "-qb", "orc/unrelated", other)
    git(repo, "update-ref", "refs/remotes/origin/" + branch, "HEAD")
    const orc = await fixture(home, repo)
    expect((await orc("runs")).code).toBe(0)
    seedRun(home, repo, copy)
    const log = join(home, "runs", runId, "agent.log")
    const archive = join(home, "archive", "runs-20261126", "20261125-162645-1b9a54", "agent-report.md")
    const decided = join(home, "backlog", "attention", "decided.json")
    const open = join(home, "backlog", "attention", "open.json")
    const reservation = join(home, "backlog", "ids", "kelp-12")
    await put(log)
    await put(archive)
    await put(reservation, "")
    await put(decided, JSON.stringify({ ...item, state: { kind: "closed", answer: { words: "Read", at: stamp, decider: "owner" } } }))
    await put(open, JSON.stringify({ ...item, state: { kind: "open" } }))
    const preview = await orc("runs", "cleanup")
    expect(preview.err).toBe("")
    expect(preview.code).toBe(0)
    for (const wanted of [runId, dirname(log), dirname(archive), decided, copy, branch]) {
      expect(preview.out).toContain(wanted)
    }
    for (const file of [log, archive, decided, open, reservation, join(copy, ".git")]) {
      expect(await Bun.file(file).exists()).toBe(true)
    }
    expect((await orc("show", runId)).code).toBe(0)

    const applied = await orc("runs", "cleanup", "--apply")
    expect(applied.err).toBe("")
    expect(applied.code).toBe(0)
    await expect(lstat(dirname(dirname(archive)))).rejects.toMatchObject({ code: "ENOENT" })
    for (const file of [log, archive, decided, join(copy, ".git")]) {
      expect(await Bun.file(file).exists()).toBe(false)
    }
    for (const file of [open, reservation, join(other, ".git"), join(home, "jobs.json")]) {
      expect(await Bun.file(file).exists()).toBe(true)
    }
    verifyEmptyHistory(home)
    expect(git(repo, "branch", "--format=%(refname:short)")).toBe("main\norc/unrelated")
    expect(git(repo, "rev-parse", "refs/remotes/origin/" + branch)).toBe(git(repo, "rev-parse", "HEAD"))
    expect((await orc("runs", "cleanup", "--apply")).code).toBe(0)
  })
}, 60_000)

test("cleanup refuses a live queue before deleting an archive", async () => {
  await withHome(async (home) => {
    const orc = await fixture(home)
    expect((await orc("runs")).code).toBe(0)
    const jobs = join(home, "jobs.json")
    const queued = JSON.stringify({ tasks: { "4": { id: 4, label: home + " kelp-12", group: "orc", path: home, status: { Queued: {} } } } })
    await put(jobs, queued)
    const archive = join(home, "archive", "runs-20261126", runId, "agent.log")
    await put(archive)
    const busy = await orc("runs", "cleanup", "--apply")
    expect(busy.code).not.toBe(0)
    expect(busy.err).toContain("pueue")
    expect(await Bun.file(jobs).text()).toBe(queued)
    expect(await Bun.file(archive).exists()).toBe(true)

  })
}, 60_000)

const prUrl = "https://github.com/example/kelp/pull/12"

const claimedFront = [
  "---", "id: 'kelp-12'", "title: 'Do the thing'", "project: 'kelp'", "machine: null", "depends_on: []", "beat: 'beat-1'", "taken_for: 'linux'",
  "account: 'main'", "taken_at: '2026-10-27T10:01:00.000Z'", "created: '2026-10-27T10:00:00.000Z'"
]

const taskFiles = {
  taken: [...claimedFront, "---", "# Do the thing", ""].join("\n"),
  closed: [
    ...claimedFront, "started_at: '2026-10-27T10:02:00.000Z'", "outcome: 'done'", "reason: 'finished'", "closed_at: '2026-10-27T11:00:00.000Z'",
    "pr: '" + prUrl + "'", "---", "# Do the thing", ""
  ].join("\n")
}

const seedTask = async (home: string, folder: keyof typeof taskFiles, prState: "open" | "merged" | null): Promise<string> => {
  await put(join(home, "backlog", folder, "kelp-12.md"), taskFiles[folder])
  if (prState !== null) {
    await put(join(home, "backlog", "pr-state", "kelp-12.json"), JSON.stringify({ pr: prUrl, state: prState }))
  }
  const answer = join(home, "backlog", "attention", "kelp-12.pr-ready.abc123.json")
  await put(answer, JSON.stringify({ ...item, kind: "pr-ready", state: { kind: "closed", answer: { words: "Hold", at: stamp, decider: "owner" } } }))
  return answer
}

const resumeRequest = (repo: string): string =>
  JSON.stringify({ task: "kelp-12", checkout: repo, provider: "acme", body: "# Do the thing\n", branch, resumeRun: runId })

const liveTasks = [
  { folder: "taken", status: "stopped", prState: null, held: "a parked run" },
  { folder: "closed", status: "succeeded", prState: "open", held: "a closed task whose held PR is still open" }
] as const

for (const { folder, status, prState, held } of liveTasks) {
  test("cleanup keeps the answer, run row, sessions, copy and branch of " + held + " so its run still resumes, instead of deleting state the task still needs", async () => {
    await withHome(async (home) => {
      const { repo, copy } = await projectWithCopy(home)
      const orc = await fixture(home, repo)
      expect((await orc("runs")).code).toBe(0)
      seedRun(home, repo, copy, status)
      const answer = await seedTask(home, folder, prState)
      const session = join(home, "runs", runId, "sessions", "session.jsonl")
      await put(session)
      const preview = await orc("runs", "cleanup")
      expect(preview.code).toBe(0)
      expect(preview.out).not.toContain("Would delete")
      const applied = await orc("runs", "cleanup", "--apply")
      expect(applied.err).toBe("")
      expect(applied.code).toBe(0)
      for (const file of [session, answer, join(copy, ".git")]) {
        expect(await Bun.file(file).exists()).toBe(true)
      }
      expect(historyRows(home)).toEqual([{ id: runId, status }])
      expect(git(repo, "branch", "--format=%(refname:short)")).toBe("main\n" + branch)
      const resumed = await orc.withInput(resumeRequest(repo), "runner", "queue")
      expect(resumed.err).toBe("")
      expect(resumed.code).toBe(0)
      expect(resumed.out).toContain("queued kelp-12 as pueue task 7")
    })
  }, 60_000)
}

test("cleanup keeps an open PR's hold and run while its closed task is grabbed for a rewrite", async () => {
  await withHome(async (home) => {
    const orc = await fixture(home)
    expect((await orc("runs")).code).toBe(0)
    seedRun(home, home, null)
    const answer = await seedTask(home, "closed", "open")
    const closed = join(home, "backlog", "closed")
    const grabbed = join(closed, ".kelp-12.grab-" + process.pid + "-" + crypto.randomUUID() + ".tmp")
    await rename(join(closed, "kelp-12.md"), grabbed)
    const session = join(home, "runs", runId, "sessions", "session.jsonl")
    await put(session)
    const applied = await orc("runs", "cleanup", "--apply")
    expect(applied.err).toBe("")
    expect(applied.code).toBe(0)
    expect(historyRows(home)).toEqual([{ id: runId, status: "succeeded" }])
    for (const file of [answer, session, grabbed]) {
      expect(await Bun.file(file).exists()).toBe(true)
    }
  })
}, 60_000)

for (const recordedIn of ["the PR state file", "a merge event with a stale open PR state file"] as const) {
  test("cleanup removes run history, the hold, and the copy when a merge is recorded in " + recordedIn + ", instead of keeping the task live", async () => {
    await withHome(async (home) => {
      const { repo, copy } = await projectWithCopy(home)
      const orc = await fixture(home, repo)
      expect((await orc("runs")).code).toBe(0)
      seedRun(home, repo, copy)
      const answer = await seedTask(home, "closed", recordedIn === "the PR state file" ? "merged" : "open")
      if (recordedIn !== "the PR state file") {
        await put(join(home, "backlog", "events", "kelp-12.merged.json"), JSON.stringify({ at: stamp, text: "PR merged" }))
      }
      const applied = await orc("runs", "cleanup", "--apply")
      expect(applied.err).toBe("")
      expect(applied.code).toBe(0)
      expect(await Bun.file(answer).exists()).toBe(false)
      await expect(lstat(copy)).rejects.toMatchObject({ code: "ENOENT" })
      expect(historyRows(home)).toEqual([])
      expect(git(repo, "branch", "--format=%(refname:short)")).toBe("main")
    })
  }, 60_000)
}

test("cleanup removes a copy that holds only ignored files instead of refusing the whole cleanup", async () => {
  await withHome(async (home) => {
    const { repo, copy } = await projectWithCopy(home)
    const orc = await fixture(home, repo)
    expect((await orc("runs")).code).toBe(0)
    seedRun(home, repo, copy)
    await put(join(copy, "build", "out.js"))
    const applied = await orc("runs", "cleanup", "--apply")
    expect(applied.err).toBe("")
    expect(applied.code).toBe(0)
    await expect(lstat(copy)).rejects.toMatchObject({ code: "ENOENT" })
    expect(historyRows(home)).toEqual([])
    expect(git(repo, "branch", "--format=%(refname:short)")).toBe("main")
  })
}, 60_000)

for (const recorded of ["recorded", "unrecorded"] as const) {
  test("cleanup keeps and reports an " + recorded + " copy with uncommitted changes and its run row, and cleans the rest instead of stopping or orphaning the copy", async () => {
    await withHome(async (home) => {
      const { repo, copy } = await projectWithCopy(home)
      const orc = await fixture(home, repo)
      expect((await orc("runs")).code).toBe(0)
      seedRun(home, repo, recorded === "recorded" ? copy : null)
      const draft = join(copy, "draft.md")
      const archive = join(home, "archive", "runs-20261126", "20261125-162645-1b9a54", "agent-report.md")
      await put(draft)
      await put(archive)
      const preview = await orc("runs", "cleanup")
      expect(preview.code).toBe(0)
      expect(preview.out).toContain("Keeping:")
      expect(preview.out).toContain(copy)
      const applied = await orc("runs", "cleanup", "--apply")
      expect(applied.err).toBe("")
      expect(applied.code).toBe(0)
      expect(applied.out).toContain(copy)
      expect(await Bun.file(draft).exists()).toBe(true)
      expect(await Bun.file(archive).exists()).toBe(false)
      expect(historyRows(home)).toEqual([{ id: runId, status: "succeeded" }])
      expect(git(repo, "branch", "--format=%(refname:short)")).toBe("main\n" + branch)
    })
  }, 60_000)
}

test("cleanup stops and removes a stale running row once no run holds the home and the queue is idle, instead of refusing forever", async () => {
  await withHome(async (home) => {
    const orc = await fixture(home)
    expect((await orc("runs")).code).toBe(0)
    seedRun(home, home, null, "running")
    const preview = await orc("runs", "cleanup")
    expect(preview.code).toBe(0)
    expect(preview.out).toContain("Stale running run record: " + JSON.stringify(runId))
    expect(historyRows(home)).toEqual([{ id: runId, status: "running" }])
    const applied = await orc("runs", "cleanup", "--apply")
    expect(applied.err).toBe("")
    expect(applied.code).toBe(0)
    expect(historyRows(home)).toEqual([])
  })
}, 60_000)

test("cleanup names an unreadable Inbox folder instead of printing an empty error", async () => {
  if (process.getuid?.() === 0) return
  await withHome(async (home) => {
    const orc = await fixture(home)
    const folder = join(home, "backlog", "attention")
    await mkdir(folder, { recursive: true })
    await chmod(folder, 0o000)
    try {
      const result = await orc("runs", "cleanup")
      expect(result.code).not.toBe(0)
      expect(result.err).toContain("orc runs cleanup: ")
      expect(result.err).toContain(folder)
    } finally {
      await chmod(folder, 0o755)
    }
  })
}, 60_000)
