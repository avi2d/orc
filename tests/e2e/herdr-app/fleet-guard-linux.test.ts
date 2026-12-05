import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

const snapshot = join(import.meta.dir, "../../../packages/herdr-app/scripts/fleet-snapshot-linux.sh")

const run = async (root: string, command: string): Promise<number> => {
  const child = Bun.spawn(["bash", "-c", 'source "$1"; config="$HOME/.config"; ' + command, "_", snapshot, root], {
    env: { ...process.env, HOME: root },
    stdout: "ignore",
    stderr: "ignore"
  })
  return child.exited
}

const checkSessionStart = async (name: string, expected: number): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "orc-fleet-"))
  const session = join(root, ".config/herdr/sessions", name)
  const server = createServer()
  try {
    expect(await run(root, 'fleet_snapshot | LC_ALL=C sort -u > "$2/fleet-before.txt"')).toBe(0)
    await mkdir(session, { recursive: true })
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(join(session, "herdr.sock"), resolve)
    })
    expect(await run(root, 'fleet_guard "$2"')).toBe(expected)
  } finally {
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(root, { recursive: true, force: true })
  }
}

test.skipIf(process.platform !== "linux")("does not reject a case when another lab starts during the run", async () => {
  await checkSessionStart("fm-lab-other-123", 0)
})

test.skipIf(process.platform !== "linux")("stops the case when a non-lab session starts during the run", async () => {
  await checkSessionStart("fm-remote-other", 90)
})
