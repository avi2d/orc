import { expect } from "bun:test"
import { fileURLToPath } from "node:url"
import type { DispatchStore } from "../../../packages/run/src/entities/dispatch-store/index"
import { openStore } from "../../unit/dispatch/store-fixture"

export const reopenAfterKill = async (worker: URL, home: string, checkpoint: "before" | "after"): Promise<DispatchStore> => {
  const child = Bun.spawnSync([process.execPath, "--no-env-file", fileURLToPath(worker), home, checkpoint], { timeout: 5_000 })
  expect(child.stderr.toString()).toBe("")
  expect(child.signalCode).toBe("SIGKILL")
  expect(child.stdout.toString().trim()).toBe(checkpoint === "before" ? "written" : "committed")
  return openStore(home)
}
