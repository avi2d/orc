import { expect, test } from "bun:test"
import { waitFor, waitForSuccess, withFixtureCore } from "../../fixtures/situations/herdr/fixture-core"

const withinOneSecond = (pending: Promise<void>): Promise<string> => Promise.race([
  pending.then(() => "resolved", (error: unknown) => error instanceof Error ? error.message : String(error)),
  Bun.sleep(1_000).then(() => "still waiting")
])

test("reports a signalled serve failure instead of waiting for a startup timeout", async () => {
  const serving = Bun.spawn(["sh", "-c", "kill -TERM $$"])
  const socket = { owner: async () => undefined, stop: async () => {} }
  const outcome = await withinOneSecond(withFixtureCore(() => serving, socket, new AbortController().signal, async () => {}))

  expect(outcome).toContain("SIGTERM")
})

test("fails a readiness wait on a signalled App instead of polling to its deadline", async () => {
  const app = Bun.spawn(["sh", "-c", "kill -SEGV $$"])
  const outcome = await withinOneSecond(
    waitFor(async () => false, app, new AbortController().signal, "The fixture App did not start.")
  )

  expect(outcome).toBe("The fixture App did not start. Signal: SIGSEGV.")
})

test("fails an open App wait on a signal instead of waiting for the outer abort", async () => {
  const app = Bun.spawn(["sh", "-c", "kill -ABRT $$"])
  const outcome = await withinOneSecond(
    waitForSuccess(app, new AbortController().signal, "The fixture App exited unsuccessfully.")
  )

  expect(outcome).toBe("The fixture App exited unsuccessfully. Signal: SIGABRT.")
})

test("ends an open App wait on a clean exit instead of reporting a failure", async () => {
  const app = Bun.spawn(["sh", "-c", "exit 0"])

  expect(await withinOneSecond(waitForSuccess(app, new AbortController().signal, "failed"))).toBe("resolved")
})
