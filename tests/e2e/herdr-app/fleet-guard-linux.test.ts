import { expect, test } from "bun:test"
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

const snapshot = join(import.meta.dir, "../../../packages/herdr-app/scripts/fleet-snapshot-linux.sh")
const ownSession = "fm-lab-Own12345"

const onlyUnderHome =
  'eval "$(declare -f fleet_snapshot | sed "1s/fleet_snapshot/host_snapshot/")"; ' +
  'fleet_snapshot() { host_snapshot "$@" | awk -v home="$HOME/" "index(\\$0, home)"; }; '

const run = async (root: string, command: string): Promise<{ code: number; stderr: string }> => {
  const child = Bun.spawn(
    ["bash", "-c", 'source "$1"; config="$HOME/.config"; ' + onlyUnderHome + command, "_", snapshot, root, ownSession],
    { env: { ...process.env, HOME: root }, stdout: "ignore", stderr: "pipe" }
  )
  const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()])
  return { code, stderr }
}

const takeBefore = (root: string) => run(root, 'fleet_snapshot "$3" | LC_ALL=C sort -u > "$2/fleet-before.txt"')
const guard = (root: string) => run(root, 'fleet_guard "$2" "$3"')

const checkSessionStart = async (name: string, expected: number): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "orc-fleet-"))
  const session = join(root, ".config/herdr/sessions", name)
  const server = createServer()
  try {
    expect((await takeBefore(root)).code).toBe(0)
    await mkdir(session, { recursive: true })
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(join(session, "herdr.sock"), resolve)
    })
    expect((await guard(root)).code).toBe(expected)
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

test.skipIf(process.platform !== "linux")(
  "stops the case instead of ignoring it when this run's own lab session leaks into the live home",
  async () => {
    await checkSessionStart(ownSession, 90)
  }
)

test.skipIf(process.platform !== "linux" || process.getuid?.() === 0)(
  "reports an unreadable final inventory instead of a changed one",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "orc-fleet-"))
    const sessions = join(root, ".config/herdr/sessions")
    try {
      await mkdir(sessions, { recursive: true })
      expect((await takeBefore(root)).code).toBe(0)
      await chmod(sessions, 0)
      const { code, stderr } = await guard(root)
      expect(code).toBe(90)
      expect(stderr).toContain("Cannot read the final fleet inventory.")
      expect(stderr).not.toContain("inventory changed")
    } finally {
      await chmod(sessions, 0o700)
      await rm(root, { recursive: true, force: true })
    }
  }
)
