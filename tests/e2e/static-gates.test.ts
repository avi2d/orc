import { expect, test } from "bun:test"
import { Schema } from "effect"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"

const root = Bun.fileURLToPath(new URL("../..", import.meta.url))
const decodeCalls = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({
  args: Schema.Array(Schema.String),
  defer: Schema.optional(Schema.String)
})))

test("successful CI jobs do not fail when SKIPS is empty", () => {
  const result = Bun.spawnSync([process.execPath, "scripts/check-job-results.ts"], {
    cwd: root,
    env: { ...process.env, SKIPS: "", RESULTS: JSON.stringify({ static: { result: "success" }, unit: { result: "success" } }) }
  })
  expect(result.stderr.toString()).toBe("")
  expect(result.exitCode).toBe(0)
  expect(result.stdout.toString().trim()).toBe("static=success unit=success")
})

for (const sameCommit of [false, true]) {
  test(`static gates do not duplicate or omit the explicit ${sameCommit ? "single-commit" : "two-commit"} range`, async () => {
    const scratch = await mkdtemp(join(root, "node_modules", ".static-gates-"))
    try {
      const trace = join(scratch, "commands.jsonl")
      await writeFile(join(scratch, "bun"), `#!${process.execPath}
import { appendFileSync } from "node:fs"
appendFileSync(process.env.GATE_TRACE, JSON.stringify({ args: process.argv.slice(2), defer: process.env.CHECKS_ADVISORIES_DEFER_SCAN }) + "\\n")
`, { mode: 0o755 })
      const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root }).stdout.toString().trim()
      const base = sameCommit ? head : Bun.spawnSync(["git", "rev-parse", "HEAD^"], { cwd: root }).stdout.toString().trim()
      const result = Bun.spawnSync([process.execPath, "scripts/check-static.ts", base, head], {
        cwd: root,
        env: { ...process.env, PATH: scratch + ":" + process.env.PATH, GATE_TRACE: trace }
      })
      expect(result.stderr.toString()).toBe("")
      expect(result.exitCode).toBe(0)
      const calls = decodeCalls((await readFile(trace, "utf8")).trim().split("\n").map((line) => JSON.parse(line)))
      const range = sameCommit ? [head] : [base, head]
      for (const gate of ["checks-commit-identity", "checks-quarantine-clock", "checks-docs", "checks-graphwalk", "checks-advisories"]) {
        expect(calls.filter(({ args }) => args[2] === gate).map(({ args }) => args)).toEqual([["x", "--no-install", gate, ...range]])
      }
      expect(calls.find(({ args }) => args[2] === "checks-advisories")?.defer).toBe("1")
      expect(calls.find(({ args }) => args[2] === "mantis")?.args).toEqual(["x", "--no-install", "mantis", "lint", "--base", sameCommit ? "HEAD^" : base])
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  })
}
