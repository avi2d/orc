import { join } from "node:path"

const need = (key: string): string => {
  const value = process.env[key]
  if (value === undefined || value === "") throw new Error("Missing scratch App setting: " + key)
  return value
}

const live = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const app = need("SCRATCH_APP_BIN")
const pid = Number(need("SCRATCH_APP_PID"))
if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error("Invalid scratch App PID.")

const appHome = need("HERDR_APP_HOME")
const socket = join(appHome, "herdr-app.sock")
const coreSocket = need("HC_SOCKET")
if (appHome !== join(need("HOME"), ".config/herdr-app") || coreSocket !== join(need("HOME"), "core.sock")) {
  throw new Error("The App and core sockets must be inside the fixture home.")
}

const holdingApp = Bun.spawnSync(["/usr/sbin/lsof", "-a", "-p", String(pid), "-t", socket])
if (holdingApp.exitCode !== 0 || holdingApp.stdout.toString().trim() !== String(pid)) {
  throw new Error("The scratch App does not own its socket.")
}

const call = async (...args: ReadonlyArray<string>): Promise<void> => {
  const code = await Bun.spawn([app, ...args], { stdout: "inherit", stderr: "inherit" }).exited
  if (code !== 0) throw new Error("The scratch App refused " + args[0] + ".")
}

await call("do", "layout.switch", "--name", "orc")
if (process.argv[2] !== "capture") {
  console.log("Read-only fixture is open. Close the scratch App to discard it.")
  while (live(pid)) await Bun.sleep(200)
} else {
  const ready = Bun.file(join(appHome, "fixture-ready"))
  const deadline = Date.now() + 30_000
  while (!(await ready.exists()) && live(pid) && Date.now() < deadline) await Bun.sleep(100)
  if (!(await ready.exists())) throw new Error("The App did not confirm the requested theme and fixture reads.")
  await call("shot", join(need("HOME"), "shot.png"))
}
