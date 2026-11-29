import { expect, test } from "bun:test"
import { lstat, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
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
  await put(pueue, '#!/bin/sh\n[ "$*" = "status --json" ] || exit 9\ncat "$CLEANUP_JOBS"\n', 0o755)
  return async (...args: ReadonlyArray<string>) => {
    const proc = Bun.spawn([process.execPath, bundlePath, ...args], {
      cwd, stdout: "pipe", stderr: "pipe",
      env: { ...process.env, HOME: home, ORC_HOME: home, CLEANUP_JOBS: jobs, PATH: dirname(pueue) + ":" + (process.env.PATH ?? "") }
    })
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    return { out, err, code }
  }
}

const git = (cwd: string, ...args: ReadonlyArray<string>): string => {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString().trim()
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
    const key = basename(repo) + "-" + new Bun.CryptoHasher("sha256").update(repo).digest("hex").slice(0, 8)
    const copy = join(home, "worktrees", key, branch)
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

test("cleanup refuses a live queue or running row before deleting an archive", async () => {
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

    await put(jobs, '{"tasks":{}}')
    seedRun(home, home, null, "running")
    const running = await orc("runs", "cleanup", "--apply")
    expect(running.code).not.toBe(0)
    expect(running.err).toContain(runId)
    expect(await Bun.file(archive).exists()).toBe(true)
    expect((await orc("show", runId)).code).toBe(0)
  })
}, 60_000)
