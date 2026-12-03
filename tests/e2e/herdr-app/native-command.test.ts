import { expect, test } from "bun:test"
import { waitForNativeCommand } from "../../fixtures/situations/herdr/native-command"

const failure = (pending: Promise<void>): Promise<unknown> => pending.then(() => undefined, (error: unknown) => error)

test("stops a stuck native command instead of waiting forever", async () => {
  const child = Bun.spawn(["/bin/sh", "-c", "exec sleep 30"], { stdout: "ignore", stderr: "ignore" })
  try {
    const error = await failure(waitForNativeCommand(child, new AbortController().signal, 50, "Copying the native App"))
    expect(error).toEqual(new Error("Copying the native App timed out."))
    expect(child.signalCode).toBe("SIGTERM")
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL")
    await child.exited
  }
})

test("stops a native command when capture is interrupted", async () => {
  const child = Bun.spawn(["/bin/sh", "-c", "exec sleep 30"], { stdout: "ignore", stderr: "ignore" })
  const cancellation = new AbortController()
  try {
    const result = waitForNativeCommand(child, cancellation.signal, 5_000, "The fixture App command shot")
    cancellation.abort(new Error("Fixture launch interrupted."))
    expect(await failure(result)).toEqual(new Error("Fixture launch interrupted."))
    expect(child.signalCode).toBe("SIGTERM")
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL")
    await child.exited
  }
})

test("reports a failed native command rather than treating it as successful", async () => {
  const child = Bun.spawn(["/bin/sh", "-c", "exit 7"], { stdout: "ignore", stderr: "ignore" })
  const error = await failure(waitForNativeCommand(child, new AbortController().signal, 5_000, "The fixture App command do"))
  expect(error).toEqual(new Error("The fixture App command do failed."))
})
