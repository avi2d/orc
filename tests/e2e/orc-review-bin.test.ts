import { expect, test } from "bun:test"
import { exists, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Schema } from "effect"
import { ReviewResultV1 } from "../../packages/review/src/shared/review-contract/index"
import { searchToolStub, start } from "./lib/review-agent-compiled"

const reviewPackage = fileURLToPath(new URL("../../packages/review/", import.meta.url))
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(ReviewResultV1))

const finding = {
  topic: "wrong-greeting", id: "greeting-1", file: "hello.txt", line: 1, severity: "major",
  action: "Restore the greeting.", description: "The change removes the greeting."
}

const nono = `#!/bin/sh
set -eu
until [ "$1" = -- ]; do shift; done
shift
exec "$@"
`

const pi = (root: string) => `#!/bin/sh
set -eu
for prompt; do :; done
until [ "$1" = --model ]; do shift; done
case "$2" in
  scripted/fail) echo 'scripted failure' >&2; exit 19 ;;
  scripted/clean) printf '%s\\n' '[]' ;;
  scripted/capture) cp "\${prompt#@}" '${root}/prompt.txt'; printf '%s\\n' '[]' ;;
  scripted/race) : > '${root}/raced.json'; printf '%s\\n' '[]' ;;
  *) printf '%s\\n' '${JSON.stringify([finding])}' ;;
esac
`

const panel = (...models: Array<string>) => ({ default: models.map((model, i) => ({ slot: `slot-${i + 1}`, models: [model] })) })

const withInstalled = async <A>(use: (folder: string, binary: string, env: NodeJS.ProcessEnv) => Promise<A>): Promise<A> => {
  const root = await mkdtemp(join(tmpdir(), "orc-review-bin-"))
  try {
    const bin = join(root, "bin")
    const home = join(root, "home")
    const git = Bun.which("git")
    if (git === null) throw new Error("The installed review test requires Git.")
    await mkdir(bin)
    await mkdir(home)
    await Promise.all([
      symlink(git, join(bin, "git")),
      writeFile(join(bin, "nono"), nono, { mode: 0o700 }),
      writeFile(join(bin, "pi"), pi(root), { mode: 0o700 }),
      writeFile(join(bin, "rg"), searchToolStub("ripgrep 14.1.0"), { mode: 0o700 }),
      writeFile(join(bin, "fd"), searchToolStub("fd 10.2.0"), { mode: 0o700 })
    ])
    const binary = join(bin, "orc-review")
    const build = start([process.execPath, "run", "build", "--outfile=" + binary], reviewPackage, Bun.env)
    if (build.exitCode !== 0) throw new Error(build.stderr.toString())
    return await use(root, binary, { PATH: bin, HOME: home, TMPDIR: root })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test.skipIf(process.platform === "win32")("the installed orc-review emits only JSON, applies config precedence and never writes results into the copy", () =>
  withInstalled(async (root, binary, env) => {
    const repo = join(root, "copy")
    await mkdir(repo)
    const git = (...args: Array<string>): string => {
      const result = start(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], repo, env)
      if (result.exitCode !== 0) throw new Error(result.stderr.toString())
      return result.stdout.toString().trim()
    }
    const commit = (name: string): string => {
      git("add", "-A")
      git("commit", "-qm", name)
      return git("rev-parse", "HEAD")
    }
    git("init", "-qb", "base")
    await writeFile(join(repo, "hello.txt"), "hello\n")
    const mergeBase = commit("common ancestor")
    git("branch", "candidate")
    await writeFile(join(repo, ".orc-review.json"), JSON.stringify({ reviewers: panel("scripted/base"), failOn: "major" }))
    const base = commit("target configuration")
    git("switch", "-q", "candidate")
    await writeFile(join(repo, "hello.txt"), "\n")
    await writeFile(join(repo, ".orc-review.json"), JSON.stringify({ reviewers: panel("scripted/fail") }))
    const head = commit("candidate configuration must be ignored")

    const run = (code: number, args: Array<string> = []) => {
      const child = start([binary, "run", "--base", "base", ...args], repo, env)
      expect(child.exitCode).toBe(code)
      expect(child.stderr.toString()).toBe("")
      const json = child.stdout.toString()
      return { json, result: decode(json) }
    }

    expect(run(3, ["--base", mergeBase]).result).toMatchObject({ status: "Blocked", reason: { kind: "no-reviewer-room" } })
    expect(run(0, ["--base", mergeBase, "--model", "scripted/default"]).result).toMatchObject({ status: "Completed", findings: [finding] })
    expect(run(4, ["--model", "scripted/fail"]).result).toMatchObject({ status: "Failed", reason: { kind: "agent", message: "Pi exited 19: scripted failure" } })

    const userDir = join(root, "home/.config/orc-review")
    const userConfig = join(userDir, "config.json")
    await mkdir(userDir, { recursive: true })
    await writeFile(userConfig, JSON.stringify({ reviewers: panel("scripted/user", "scripted/fail"), failOn: "minor" }))
    expect(run(2, ["--base", mergeBase]).result).toMatchObject({ status: "Incomplete", findings: [finding], completed: [{ model: "scripted/user" }] })
    await writeFile(userConfig, JSON.stringify({ reviewers: panel("scripted/user"), failOn: "blocker" }))
    expect(run(0, ["--base", mergeBase]).result).toMatchObject({ status: "Completed", completed: [{ model: "scripted/user" }] })

    const out = join(root, "result.json")
    const completed = run(1, ["--out", out])
    expect(completed.result).toMatchObject({ status: "Completed", base, mergeBase, head, findings: [finding], completed: [{ model: "scripted/base" }] })
    expect(await readFile(out, "utf8")).toBe(completed.json)
    expect(run(0, ["--model", "scripted/flag", "--fail-on", "blocker"]).result).toMatchObject({ status: "Completed", findings: [finding], completed: [{ model: "scripted/flag" }] })
    expect(run(0, ["--model", "scripted/clean", "--fail-on", "minor"]).result).toMatchObject({ status: "Completed", findings: [] })

    expect(run(4, ["--out", out]).result).toMatchObject({ status: "Failed", reason: { message: expect.stringContaining("new file") } })
    const alias = join(root, "alias")
    await symlink(repo, alias)
    for (const path of ["result.json", join(alias, "result.json")]) {
      expect(run(4, ["--out", path]).result).toMatchObject({ status: "Failed", reason: { message: expect.stringContaining("must not write") } })
    }
    await mkdir(join(repo, "sub"))
    expect(run(4, ["--repo", join(repo, "sub"), "--out", join(repo, "result.json")]).result)
      .toMatchObject({ status: "Failed", reason: { message: expect.stringContaining("must not write") } })
    expect(await exists(join(repo, "result.json"))).toBe(false)
    expect(git("status", "--porcelain")).toBe("")
  }), 60_000)

test.skipIf(process.platform === "win32")("the installed orc-review sends each matched path rule under its glob and drops unmatched and empty rules", () =>
  withInstalled(async (root, binary, env) => {
    const repo = join(root, "copy")
    await mkdir(repo)
    const git = (...args: Array<string>): string => {
      const result = start(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], repo, env)
      if (result.exitCode !== 0) throw new Error(result.stderr.toString())
      return result.stdout.toString().trim()
    }
    git("init", "-qb", "base")
    await writeFile(join(repo, "hello.txt"), "hello\n")
    await writeFile(join(repo, ".no-mistakes.yaml"), [
      "review:",
      "  path_instructions:",
      "    - path: \"hello.txt\"",
      "      instructions: |",
      "        Keep the greeting.",
      "    - path: \"docs/**\"",
      "      instructions: \"Flag vague prose.\"",
      "    - path: \"*.txt\"",
      "      instructions: \"  \""
    ].join("\n") + "\n")
    git("add", "-A")
    git("commit", "-qm", "base")
    git("switch", "-qc", "candidate")
    await writeFile(join(repo, "hello.txt"), "\n")
    git("commit", "-qam", "candidate")

    const child = start([binary, "run", "--base", "base", "--model", "scripted/capture"], repo, env)
    expect(child.stderr.toString()).toBe("")
    expect(child.exitCode).toBe(0)
    const prompt = await readFile(join(root, "prompt.txt"), "utf8")
    expect(prompt.slice(prompt.indexOf("Review rules:\n"), prompt.indexOf("\n\nDiff:\n"))).toBe("Review rules:\nRule for hello.txt:\nKeep the greeting.")
  }), 60_000)

test.skipIf(process.platform === "win32")("the installed orc-review saves a Failed input result to --out and keeps a completed review on stdout when --out cannot be saved", () =>
  withInstalled(async (root, binary, env) => {
    const repo = join(root, "copy")
    await mkdir(repo)
    const git = (...args: Array<string>): string => {
      const result = start(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], repo, env)
      if (result.exitCode !== 0) throw new Error(result.stderr.toString())
      return result.stdout.toString().trim()
    }
    git("init", "-qb", "base")
    await writeFile(join(repo, "hello.txt"), "hello\n")
    git("add", "-A")
    git("commit", "-qm", "base")
    git("switch", "-qc", "candidate")
    await writeFile(join(repo, "hello.txt"), "\n")
    git("commit", "-qam", "candidate")

    await writeFile(join(repo, "untracked.txt"), "dirty\n")
    const failedOut = join(root, "failed.json")
    const dirty = start([binary, "run", "--base", "base", "--model", "scripted/clean", "--out", failedOut], repo, env)
    expect(dirty.exitCode).toBe(4)
    expect(decode(dirty.stdout.toString())).toMatchObject({ status: "Failed", reason: { kind: "input", message: expect.stringContaining("clean") } })
    expect(await readFile(failedOut, "utf8")).toBe(dirty.stdout.toString())
    await rm(join(repo, "untracked.txt"))

    const raced = start([binary, "run", "--base", "base", "--model", "scripted/race", "--out", join(root, "raced.json")], repo, env)
    expect(raced.exitCode).toBe(0)
    expect(decode(raced.stdout.toString())).toMatchObject({ status: "Completed", findings: [] })
    expect(raced.stderr.toString()).toContain("cannot save --out")
    expect(await readFile(join(root, "raced.json"), "utf8")).toBe("")
  }), 60_000)
