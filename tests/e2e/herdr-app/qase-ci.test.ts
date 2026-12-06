import { expect, test } from "bun:test"
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../../../", import.meta.url))

const run = async (scenario: string) => {
  const directory = await mkdtemp(join(root, ".qase-ci-test-"))
  try {
    const bin = join(directory, "bin")
    await mkdir(bin)
    for (const name of ["gh", "bun"]) {
      await copyFile(join(root, "tests/fixtures/qase", name + ".sh"), join(bin, name))
      await chmod(join(bin, name), 0o755)
    }
    const log = join(directory, "calls")
    const child = Bun.spawn(["bash", "tests/e2e/herdr-app/run-qase-ci.sh"], {
      cwd: root, stdout: "pipe", stderr: "pipe",
      env: {
        PATH: bin + ":" + process.env["PATH"], RUNNER_TEMP: directory,
        QASE_TESTOPS_API_TOKEN: "test-token-sentinel", GITHUB_REPOSITORY: "example/orc",
        GITHUB_RUN_ID: "123", GITHUB_RUN_ATTEMPT: "2",
        TEST_QASE_CI_SCENARIO: scenario, TEST_QASE_CI_LOG: log
      }
    })
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited
    ])
    return { stdout, stderr, exitCode, calls: await readFile(log, "utf8") }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test("refuses an absent Herdr job instead of publishing unverified earlier evidence", async () => {
  const result = await run("missing-job")
  expect(result.exitCode).toBe(1)
  expect(result.stdout).not.toContain("published evidence")
})

test("confirmed artifact absence permits fallback instead of failing the Qase-only rerun", async () => {
  const result = await run("missing-artifact")
  expect(result.exitCode, result.stderr).toBe(0)
  expect(result.stdout).toContain("published evidence from artifacts-101")
})

test.each(["failed-job", "new-success", "mismatched-failure"])(
  "a rerun after a new Herdr App job does not publish stale passing evidence: %s", async (scenario) => {
    const result = await run(scenario)
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain("Nothing was published to Qase.")
    expect(result.stdout).not.toContain("published evidence")
  }
)

test("a Qase-only rerun after a failed Herdr App job publishes its copied evidence instead of refusing it", async () => {
  const result = await run("copied-failure")
  expect(result.exitCode, result.stderr).toBe(0)
  expect(result.stdout).toContain("published evidence from artifacts-101")
})

test("a current artifact publishes current evidence instead of an older attempt", async () => {
  const result = await run("available")
  expect(result.exitCode, result.stderr).toBe(0)
  expect(result.stdout).toContain("published evidence from artifacts-202")
  expect(result.calls).not.toContain("/attempts/1/")
})

test.each(["query-error", "download-error"])(
  "%s stops publication instead of hiding the failure behind stale evidence", async (scenario) => {
    const result = await run(scenario)
    expect(result.exitCode).toBe(1)
    expect(result.stdout).not.toContain("published evidence")
    expect(result.calls).not.toContain("/attempts/1/")
  }
)

test("multiple Herdr jobs fail instead of silently selecting an earlier attempt", async () => {
  const result = await run("ambiguous-job")
  expect(result.exitCode).toBe(1)
  expect(result.stderr).toContain("No unique Herdr App job")
  expect(result.stdout).not.toContain("published evidence")
  expect(result.calls).not.toContain("/attempts/1/")
})
