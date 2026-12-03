import { expect, test } from "bun:test"
import { coreIsolated } from "../../fixtures/situations/herdr/core-isolation"
import { waitFor, waitForSuccess, withFixtureCore } from "../../fixtures/situations/herdr/fixture-core"

const coreSocket = "/fixture/core.sock"
const liveCore = "/login/.local/state/herdr-core"
const processes = "100 1\n220 210\n210 200\n200 100\n300 100\n999 1\n"
const listener = "p300\nf8\nd0x300\nn/fixture/core.sock\n"

const check = (sockets: string): boolean => coreIsolated(200, 300, coreSocket, liveCore, (args) => {
  if (args[0] === "/bin/ps") return processes
  expect(args).toEqual(["/usr/sbin/lsof", "-a", "-p", "200,210,220,300", "-U", "-Fpfnd"])
  return sockets
})

test("accepts the child connector instead of requiring the GUI to own the core socket", () => {
  expect(check(listener + "p200\nf4\nd0x200\nn/fixture/herdr-app.sock\np220\nf5\nd0x220\nn/fixture/core.sock\n")).toBe(true)
})

test("accepts a Darwin peer address instead of requiring a path on an unbound connector", () => {
  expect(check(listener + "p300\nf9\nd0x301\nn/fixture/core.sock\np210\nf5\nd0x210\nn->0x301\n")).toBe(true)
})

test("accepts the core's reciprocal peer instead of requiring the client to report the server address", () => {
  expect(check(listener + "p300\nf9\nd0x301\nn->0x210\np210\nf5\nd0x210\nn->(none)\n")).toBe(true)
})

test("rejects live-core paths on both the GUI and its descendants even with a private connection", () => {
  for (const pid of [200, 210, 220]) {
    expect(() => check(listener + "p210\nf5\nd0x210\nn->0x300\np" + pid +
      "\nf6\nd0x600\nn/login/.local/state/herdr-core/default/default.sock\n")).toThrow("live core")
  }
})

test("refuses an unrelated or unknown peer instead of treating a private listener as connection proof", () => {
  for (const connector of [
    "p210\nf5\nd0x210\nn->0x999\n",
    "p999\nf5\nd0x999\nn->0x300\n",
    ""
  ]) expect(check(listener + connector)).toBe(false)
})

test("refuses a named client socket without proof that the fixture core owns its listener", () => {
  expect(check("p210\nf5\nd0x210\nn/fixture/core.sock\n")).toBe(false)
})

test("rejects an empty process inventory instead of passing an empty isolation scan", () => {
  expect(() => coreIsolated(200, 300, coreSocket, liveCore, () => "")).toThrow("process tree")
})

const withinOneSecond = (pending: Promise<void>): Promise<string> => Promise.race([
  pending.then(() => "resolved", (error: Error) => error.message),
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

test("waits after serve exits zero and stops the detached socket owner instead of the launcher PID", async () => {
  const serving = {
    pid: 101,
    exitCode: 0,
    signalCode: null,
    exited: Promise.resolve(0),
    kill: () => { throw new Error("Cannot stop an exited serve command.") }
  }
  const detachedPid = 102
  const stopped: number[] = []
  let checks = 0
  const socket = {
    owner: async () => ++checks === 1 ? undefined : detachedPid,
    stop: async (pid: number) => { stopped.push(pid) }
  }

  await withFixtureCore(() => serving, socket, new AbortController().signal, async (pid) => {
    expect(pid).toBe(detachedPid)
    expect(stopped).toEqual([])
  })

  expect(stopped).toEqual([detachedPid])
})
