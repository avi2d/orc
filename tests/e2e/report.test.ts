import { describe, expect, test } from "bun:test"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { formatReport } from "../../packages/run/src/features/running-a-task/run-record"
import {
  capturedSession,
  cleanFinish,
  commitOnBranch,
  runStep,
  sandboxResult,
  sessionEnding,
  withHome,
  withRepo
} from "./run-helpers"

describe("the run report", () => {
  test("a green run lands report.md beside its evidence with the task, PR and signals", async () => {
    await withRepo(async (dir) => {
      await withHome(async (home) => {
        const sha = await commitOnBranch(dir, "orc/test")
        await capturedSession(home, sessionEnding(cleanFinish))
        await writeFile(join(dir, ".no-mistakes.yaml"), "commands:\n  lint: bun run lint\n")
        const outcome = await runStep(dir, home, sandboxResult(sha), async () => ({ stdout: "lint ok", stderr: "", exitCode: 0 }))
        expect(outcome.report.completed).toBe(true)
        const runDir = join(home, "runs", "step-run-1")
        const report = await readFile(join(runDir, "report.md"), "utf8")
        expect(report).toContain("# Run report step-run-1")
        expect(report).toContain("Do the thing.")
        expect(report).toContain("Task: file://" + runDir + "/task.md")
        expect(report).toContain("PR: https://github.com/o/r/pull/7")
        expect(report).toContain("## Steps")
        expect(report).toContain("- implement: passed")
        expect(report).toContain("- checks round 1: passed file://" + runDir + "/session/checks-1.txt")
        expect(report).toContain("- pr: opened")
        expect(report).toContain("## Evidence")
        expect(report).toContain("- task: file://" + runDir + "/task.md")
        expect(report).toContain("- implement: file://" + runDir + "/implement-1.md")
        expect(report).toContain("## Signals")
        expect(report).toContain("commit-count")
        expect(report).toContain("## Result")
        const terminal = formatReport(outcome.report)
        expect(terminal).toContain("run folder: file://" + runDir)
        expect(terminal).toContain("report: file://" + runDir + "/report.md")
        expect(terminal).toMatch(/^agent file: file:\/\/\/\S+\/bundled\/implementer\.md \(bundled\)$/m)
        expect(terminal).toMatch(/^session file: file:\/\/\/\S+\.jsonl$/m)
        expect(terminal).toContain("pr: https://github.com/o/r/pull/7")
      })
    })
  }, 60_000)

})
