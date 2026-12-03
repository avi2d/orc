import { expect, test } from "bun:test"
import { waitForNativeCommand } from "../../fixtures/situations/herdr/native-command"

test("stops a stuck native command instead of waiting forever", async () => {
  const child = Bun.spawn(["/bin/sh", "-c", "exec sleep 30"], { stdout: "ignore", stderr: "ignore" })
  try {
    await expect(waitForNativeCommand(child, new AbortController().signal, 50, "Copying the native App"))
      .rejects.toThrow("Copying the native App timed out.")
    expect(child.exitCode).not.toBeNull()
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
    await expect(result).rejects.toThrow("Fixture launch interrupted.")
    expect(child.exitCode).not.toBeNull()
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL")
    await child.exited
  }
})

test("reports a failed native command rather than treating it as successful", async () => {
  const child = Bun.spawn(["/bin/sh", "-c", "exit 7"], { stdout: "ignore", stderr: "ignore" })
  await expect(waitForNativeCommand(child, new AbortController().signal, 5_000, "The fixture App command do"))
    .rejects.toThrow("The fixture App command do failed.")
})
