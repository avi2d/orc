import { describe, expect, test } from "bun:test"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { runStatus } from "../../packages/run/src/entities/run-history/index"
import type { FakeAgent } from "../lib/fake-ops"
import { capturedSession, cleanFinish, commitOnBranch, ghPrLink, git, readyToCheck, recordingKinds, runDirectPrResume, runDirectPrStep, runOrcDeliveryStep, sandboxResult, sessionEnding, withHome, withOrigin, withPushedBase, withRepo } from "./run-helpers"

const branchOn = (origin: string): string | null => {
  const shown = Bun.spawnSync(["git", "rev-parse", "--verify", "--quiet", "refs/heads/orc/test"], { cwd: origin })
  return shown.exitCode === 0 ? shown.stdout.toString().trim() : null
}

const lintPasses = async () => ({ stdout: "lint ok", stderr: "", exitCode: 0 })

const callLines = (calls: string): ReadonlyArray<string> => calls.split("\n").filter((line) => line !== "")

describe("orc delivery", () => {
  test("malformed reviewer output fails the review step by name instead of opening a PR", async () => {
    await withRepo(async (dir) => {
      await withHome(async (home) => {
        await withPushedBase(dir, async () => {
          const sha = await readyToCheck(dir, home)
          git(dir, ["checkout", "-q", "orc/test"])
          const outcome = await runOrcDeliveryStep(dir, home, recordingKinds(async (run, sessionsDir) => {
            if (run.agent.kind !== "reviewer") return sandboxResult(sha)(run, sessionsDir)
            const sessionFile = join(sessionsDir, "review-invalid.jsonl")
            await writeFile(sessionFile, sessionEnding({ role: "assistant", content: [{ type: "text", text: "[{}]" }], stopReason: "stop", usage: { input: 1, output: 1 } }))
            return { sessionFile, commits: [] }
          }, []), lintPasses)
          expect(outcome.steps).toContainEqual({ name: "review", status: "failed" })
          expect(outcome.report.endReason).toContain("OrcReviewOutputError")
          expect(outcome.ghCalls).toBe("")
        })
      })
    })
  })

  test("rebases before checks and records the reviewer findings instead of skipping review", async () => {
    await withRepo(async (dir) => {
      await withHome(async (home) => {
        await withPushedBase(dir, async () => {
          const baseBranch = git(dir, ["branch", "--show-current"])
          const sha = await readyToCheck(dir, home)
          await writeFile(join(dir, "base.txt"), "new base\n")
          git(dir, ["add", "base.txt"])
          git(dir, ["commit", "-qm", "base update"])
          const base = git(dir, ["rev-parse", "HEAD"])
          git(dir, ["push", "origin", baseBranch])
          git(dir, ["checkout", "-q", "orc/test"])
          const kinds: Array<string> = []
          let checkedBase = ""
          const outcome = await runOrcDeliveryStep(dir, home, recordingKinds(async (run, sessionsDir) => {
            if (run.agent.kind !== "reviewer") return sandboxResult(sha)(run, sessionsDir)
            const sessionFile = join(sessionsDir, "review.jsonl")
            await writeFile(sessionFile, sessionEnding({ role: "assistant", content: [{ type: "text", text: JSON.stringify([]) }], stopReason: "stop", usage: { input: 1, output: 1 } }))
            expect(checkedBase).not.toBe("")
            return { sessionFile, commits: [] }
          }, kinds), async () => {
            checkedBase = git(dir, ["rev-parse", "HEAD^"])
            return lintPasses()
          })
          expect(checkedBase).toBe(base)
          expect(kinds).toEqual(["implementer", "reviewer", "reviewer"])
          expect(outcome.steps).toContainEqual({ name: "review", status: "passed" })
          expect(outcome.signals).toContainEqual({ name: "review-findings", value: "0" })
          expect(JSON.parse(await readFile(join(home, "runs", "step-run-1", "review.json"), "utf8"))).toEqual([])
          expect(outcome.ghCalls).toContain("pr create --head orc/test")
          expect(outcome.ghCalls).not.toContain("check-runs")
          expect(outcome.report.prLink).toBe(ghPrLink)
        })
      })
    })
  })
})

test.each(["orc", "direct-PR"] as const)("%s publishes all five author sections and refreshes only one Validation record", async (mode) => {
  await withRepo(async (dir) => {
    await withHome(async (home) => {
      await withPushedBase(dir, async () => {
        const sha = await readyToCheck(dir, home)
        git(dir, ["checkout", "-q", "orc/test"])
        const forgeBodyFile = join(home, "forge.md")
        const run = (runHome: string) => {
          const agent: FakeAgent = async (request, sessionsDir) => {
            if (request.agent.kind !== "reviewer") return sandboxResult(sha)(request, sessionsDir)
            const sessionFile = join(sessionsDir, request.logFile + ".jsonl")
            const drafting = request.logFile === "pr-draft.log"
            if (drafting) {
              expect(request.prompt).not.toContain("task.md")
              expect(await readFile(join(runHome, "runs", "step-run-1", "session", "diff.md"), "utf8")).toContain("+work")
            }
            const text = drafting ? JSON.stringify({
              why: "The fixture had no work file.",
              whatChanged: "- Add the work file.",
              beforeAfter: "Before, the file was absent. After, it contains work.",
              howChecked: "",
              outOfScope: "The seed file stays the same.",
              diagram: "flowchart LR\n  task --> work"
            }) : "[]"
            await writeFile(sessionFile, sessionEnding({ role: "assistant", content: [{ type: "text", text }], stopReason: "stop", usage: { input: 1, output: 1 } }))
            return { sessionFile, commits: [] }
          }
          return mode === "orc"
            ? runOrcDeliveryStep(dir, runHome, agent, lintPasses, undefined, { forgeBodyFile })
            : runDirectPrStep(dir, runHome, agent, lintPasses, undefined, { forgeBodyFile })
        }
        const created = await run(home)
        expect(created.report.prLink).toBe(ghPrLink)
        if (created.ghBody === null) throw new Error("the forge did not get a body")
        const author = [
          "## Why\n\nThe fixture had no work file.",
          "## What changed\n\n- Add the work file.\n\n```mermaid\nflowchart LR\n  task --> work\n```",
          "## Before and After\n\nBefore, the file was absent. After, it contains work.",
          "## How it was checked\n\nNo separate author checks were recorded. See Orc's Validation record below.",
          "## What is out of scope or left\n\nThe seed file stays the same."
        ].join("\n\n")
        expect(created.ghBody).toStartWith(author + "\n\n")
        expect(created.ghBody.match(/^## .+$/gm)).toHaveLength(5)
        expect(created.ghBody).toContain("- lint: passed")
        const edited = author.replace("The seed file stays the same.", "The author checked that the seed file stayed the same.  ")
        await writeFile(forgeBodyFile, created.ghBody.replace(author, edited))
        await writeFile(join(dir, ".no-mistakes.yaml"), "commands:\n  typecheck: bun run typecheck\n")

        await withHome(async (nextHome) => {
          await capturedSession(nextHome, sessionEnding(cleanFinish))
          const refreshed = await run(nextHome)
          expect(refreshed.report.prLink).toBe(ghPrLink)
          expect(refreshed.ghCalls).not.toContain("pr create")
          expect(refreshed.ghCalls).toContain("pr edit " + ghPrLink + " --body-file ")
          expect(refreshed.ghBody).toStartWith(edited + "\n\n")
          expect(refreshed.ghBody?.match(/^<details>\n<summary>Validation<\/summary>$/gm)).toHaveLength(1)
          expect(refreshed.ghBody).toContain("Orc results for `" + sha + "`.")
          expect(refreshed.ghBody).toContain("- typecheck: passed")
          expect(refreshed.ghBody).not.toContain("- lint: passed")
        })
      })
    })
  })
}, 60_000)

describe("a direct-PR run opens its own PR after the checks", () => {
  test("pushes the branch before opening its PR", async () => {
    await withRepo(async (dir) => {
      await withHome(async (home) => {
        await withOrigin(dir, async (origin) => {
          const sha = await readyToCheck(dir, home)
          const kinds: Array<string> = []
          const outcome = await runDirectPrStep(dir, home, recordingKinds(sandboxResult(sha), kinds), lintPasses)
          const bodyFile = join(home, "runs", "step-run-1", "pr-body.md")
          expect(kinds).toEqual(["implementer", "reviewer", "reviewer", "reviewer"])
          expect(outcome.report.endReason).toContain("The review turn failed, so the review did not pass")
          expect(branchOn(origin)).toBe(sha)
          expect(callLines(outcome.ghCalls)).toEqual([
            "pr list --head orc/test --state open --json url --jq .[0].url // empty",
            "pr create --head orc/test --title work --body-file " + bodyFile
          ])
          expect(outcome.report.completed).toBe(true)
          expect(outcome.report.prLink).toBe(ghPrLink)
          expect(outcome.run?.prLink).toBe(ghPrLink)
          expect(outcome.run?.status).toBe("succeeded")
          expect(outcome.signals).not.toContainEqual(expect.objectContaining({ name: "open-question" }))
          expect(outcome.steps).toContainEqual({ name: "review", status: "failed" })
          expect(outcome.steps).toContainEqual({ name: "pr", status: "passed" })
          expect(outcome.steps).not.toContainEqual(expect.objectContaining({ name: "no-mistakes" }))
          const body = await readFile(bodyFile, "utf8")
          expect(outcome.ghBody).toBe(body)
          expect(body).toContain("- lint: passed")
          expect(body).not.toContain("Do the thing.")
          expect(body).toContain("## Why\n\nNo reason was recorded for this change. See What changed.\n\n## What changed")
        })
      })
    })
  })

  test("a test-only config records skipped checks instead of passed checks, also on resume", async () => {
    await withRepo(async (dir) => {
      await withHome(async (home) => {
        await withOrigin(dir, async () => {
          const sha = await readyToCheck(dir, home)
          await writeFile(join(dir, ".no-mistakes.yaml"), "commands:\n  test: forbidden-test-runner\n")
          const outcome = await runDirectPrStep(dir, home, sandboxResult(sha), async () => {
            throw new Error("a skipped test command must not start")
          })
          expect(outcome.steps).toContainEqual({ name: "checks", status: "skipped" })
          expect(outcome.report.checksRounds).toHaveLength(1)
          expect(outcome.report.checksRounds?.[0]).toMatchObject({ passed: false, checks: [], failed: [] })
          expect(outcome.report.completed).toBe(true)
          expect(runStatus(outcome.report)).toBe("completed")
          expect(outcome.report.endReason).toContain("No local checks ran.")
          expect(outcome.report.endReason).not.toContain("checks passed")
          expect(await readFile(join(home, "runs", "step-run-1", "pr-body.md"), "utf8")).toContain("No local checks ran.")
          const resumed = await runDirectPrResume(dir, home, sandboxResult(sha), async () => {
            throw new Error("a resumed skipped test command must not start")
          }, [])
          expect(resumed.steps).toContainEqual({ name: "checks", status: "skipped" })
          expect(resumed.report.checksRounds).toHaveLength(1)
          expect(resumed.report.completed).toBe(true)
          expect(runStatus(resumed.report)).toBe("completed")
        })
      })
    })
  })

  test("opens a new PR when the branch has no open PR instead of reusing a closed one", async () => {
    await withRepo(async (dir) => {
      await withHome(async (home) => {
        await withOrigin(dir, async () => {
          const sha = await readyToCheck(dir, home)
          const outcome = await runDirectPrStep(dir, home, sandboxResult(sha), lintPasses)
          expect(callLines(outcome.ghCalls)[0]).toBe("pr list --head orc/test --state open --json url --jq .[0].url // empty")
          expect(callLines(outcome.ghCalls).some((line) => line.startsWith("pr create --head orc/test"))).toBe(true)
          expect(outcome.report.prLink).toBe(ghPrLink)
          expect(outcome.report.completed).toBe(true)
          expect(outcome.run?.status).toBe("succeeded")
        })
      })
    })
  })

  test("a failing check pushes nothing and opens no PR instead of shipping the red branch", async () => {
    await withRepo(async (dir) => {
      await withHome(async (home) => {
        await withOrigin(dir, async (origin) => {
          const sha = await commitOnBranch(dir, "orc/test")
          await capturedSession(home, sessionEnding(cleanFinish))
          await writeFile(join(dir, ".no-mistakes.yaml"), "commands:\n  lint: bun run lint\n")
          const outcome = await runDirectPrStep(dir, home, sandboxResult(sha), async () => ({ stdout: "", stderr: "lint blew up", exitCode: 1 }))
          expect(outcome.ghCalls).toBe("")
          expect(branchOn(origin)).toBeNull()
          expect(outcome.report.completed).toBe(false)
          expect(outcome.report.prLink).toBeNull()
          expect(outcome.run?.status).toBe("failed")
          expect(outcome.run?.endReason).toContain("No PR opens")
        })
      })
    })
  })

  test("a push that fails opens no PR instead of calling gh on an unpushed branch", async () => {
    await withRepo(async (dir) => {
      await withHome(async (home) => {
        const sha = await readyToCheck(dir, home)
        const outcome = await runDirectPrStep(dir, home, sandboxResult(sha), lintPasses)
        expect(outcome.ghCalls).toBe("")
        expect(outcome.report.completed).toBe(false)
        expect(outcome.report.prLink).toBeNull()
        expect(outcome.run?.status).toBe("failed")
        expect(outcome.run?.endReason).toContain("git push of orc/test failed")
        expect(outcome.steps).toContainEqual({ name: "pr", status: "failed" })
      })
    })
  })
})
