import { test, expect } from "bun:test"
import { mkdtemp, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { loadReviewInput } from "@avi2dg/orc-review/review-input"
import { BunServices } from "@effect/platform-bun"
import { Effect } from "effect"

const settings = ".orc-review.json"
const ruleFile = "review[team].md"
const changedFile = "new\nname.txt"

const fixtureGit = (repo: string, args: ReadonlyArray<string>): string => {
  const result = Bun.spawnSync(["git", "-C", repo, ...args], {
    env: {
      PATH: Bun.env.PATH ?? "",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Fixture",
      GIT_AUTHOR_EMAIL: "fixture@example.invalid",
      GIT_COMMITTER_NAME: "Fixture",
      GIT_COMMITTER_EMAIL: "fixture@example.invalid",
      LC_ALL: "C"
    }
  })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString()
}

const writeSettings = (repo: string, instructions: string) => Bun.write(join(repo, settings), JSON.stringify({
  version: 1,
  rules: { files: [ruleFile], paths: [{ path: "*.txt", instructions }] }
}) + "\n")

const withRepo = async <A>(use: (repo: string) => Promise<A>): Promise<A> => {
  const repo = await mkdtemp(join(tmpdir(), "orc-review-input-"))
  try {
    fixtureGit(repo, ["init", "-q", "-b", "main"])
    return await use(repo)
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
}

const commit = (repo: string, message: string): string => {
  fixtureGit(repo, ["add", "-A"])
  fixtureGit(repo, ["commit", "-qm", message])
  return fixtureGit(repo, ["rev-parse", "HEAD"]).trim()
}

const diverge = async (repo: string) => {
  await writeSettings(repo, "Ancestor rules")
  await Bun.write(join(repo, ruleFile), "Ancestor file\n")
  const mergeBaseSha = commit(repo, "ancestor")
  fixtureGit(repo, ["branch", "change"])
  await writeSettings(repo, "Target rules")
  await Bun.write(join(repo, ruleFile), "Target file\n")
  await Bun.write(join(repo, "target-only.txt"), "Not proposed\n")
  const baseSha = commit(repo, "target")
  fixtureGit(repo, ["switch", "-q", "change"])
  await writeSettings(repo, "Proposed rules")
  await Bun.write(join(repo, ruleFile), "Proposed file\n")
  await Bun.write(join(repo, changedFile), "Proposed content\n")
  const headSha = commit(repo, "change")
  return { baseSha, mergeBaseSha, headSha }
}

const load = (repo: string) => Effect.runPromise(loadReviewInput({
  repo, base: "main", head: "change"
}).pipe(Effect.provide(BunServices.layer)))

test("the patch excludes target-only changes and its path list preserves a newline in a name", () => withRepo(async (repo) => {
  const shas = await diverge(repo)
  const input = await load(repo)
  expect(input).toMatchObject(shas)
  expect(input.changedPaths).toEqual([settings, changedFile, ruleFile])
  expect(input.diff).toBe(fixtureGit(repo, ["diff", shas.mergeBaseSha, shas.headSha, "--"]))
  expect(fixtureGit(repo, ["status", "--porcelain"])).toBe("")
}))

test("neither the common ancestor nor the proposed tree can supply review rules", () => withRepo(async (repo) => {
  await diverge(repo)
  expect((await load(repo)).rules).toEqual({
    files: [{ path: ruleFile, instructions: "Target file\n" }],
    paths: [{ path: "*.txt", instructions: "Target rules" }]
  })
}))

test("a clean checkout of the target cannot stand in for the requested head", () => withRepo(async (repo) => {
  const { baseSha, headSha } = await diverge(repo)
  fixtureGit(repo, ["switch", "-q", "main"])
  await expect(load(repo)).rejects.toMatchObject({ reason: "checkout", message: `The checkout is at ${baseSha}. Review needs ${headSha}.` })
}))

test.each(["unstaged", "staged", "untracked"])("a checkout with %s edits cannot stand in for the committed head", (kind) => withRepo(async (repo) => {
  await diverge(repo)
  const path = kind === "untracked" ? "untracked.txt" : changedFile
  await Bun.write(join(repo, path), "Dirty change\n")
  if (kind === "staged") fixtureGit(repo, ["add", "--", path])
  await expect(load(repo)).rejects.toMatchObject({ reason: "checkout", message: "Review needs a clean working tree and index." })
}))

test("valid rules in head cannot hide invalid rules in the target", () => withRepo(async (repo) => {
  await diverge(repo)
  fixtureGit(repo, ["switch", "-q", "main"])
  await Bun.write(join(repo, settings), '{"version":1,"rules":{"paths":[{"path":"*.txt","instructions":42}]}}\n')
  const invalidBase = commit(repo, "bad target rules")
  fixtureGit(repo, ["switch", "-q", "change"])
  await expect(load(repo)).rejects.toMatchObject({
    reason: "rules",
    message: expect.stringContaining(`Invalid ${settings} at base ${invalidBase}:`)
  })
}))

test("a symlink in the target cannot stand in for a committed rule file", () => withRepo(async (repo) => {
  await diverge(repo)
  fixtureGit(repo, ["switch", "-q", "main"])
  await rm(join(repo, ruleFile))
  await symlink("target-only.txt", join(repo, ruleFile))
  const symlinkBase = commit(repo, "symlink rule")
  fixtureGit(repo, ["switch", "-q", "change"])
  await expect(load(repo)).rejects.toMatchObject({ reason: "rules", message: `${ruleFile} is not a regular file at base ${symlinkBase}.` })
}))
