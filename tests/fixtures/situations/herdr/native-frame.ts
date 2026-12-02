import { lstat, rename, writeFile } from "node:fs/promises"
import { userInfo } from "node:os"
import { dirname, join } from "node:path"
import { fixtureEnv } from "../home"
import { coreIsolated } from "./core-isolation"

const systemPath = "/usr/bin:/bin:/usr/sbin:/sbin"

type Child = Pick<Bun.Subprocess, "exitCode" | "exited" | "kill">

const stop = async (child: Child): Promise<void> => {
  if (child.exitCode === null) child.kill("SIGTERM")
  await Promise.race([child.exited, Bun.sleep(2_000)])
  if (child.exitCode === null) child.kill("SIGKILL")
  await child.exited
}

const waitFor = async (
  ready: () => Promise<boolean>, child: Pick<Child, "exitCode">, signal: AbortSignal, failure: string
): Promise<void> => {
  const deadline = Date.now() + 30_000
  while (!signal.aborted && child.exitCode === null && Date.now() < deadline) {
    if (await ready()) return
    await Bun.sleep(100)
  }
  throw new Error(failure)
}

const isSocket = async (path: string): Promise<boolean> =>
  (await lstat(path).catch(() => null))?.isSocket() === true

const render = async (
  home: string, sourceBundle: string, core: string, version: string, session: string, capture: boolean, signal: AbortSignal
): Promise<void> => {
  const bundle = join(home, "Herdr.app")
  const app = join(bundle, "Contents/MacOS/Herdr")
  const appHome = join(home, ".config/herdr-app")
  const coreSocket = join(home, "core.sock")
  const appSocket = join(appHome, "herdr-app.sock")
  const loginHome = userInfo().homedir
  const env = {
    ...fixtureEnv(home),
    HOME: loginHome,
    PATH: systemPath,
    SHELL: "/bin/sh",
    HC_SESSION: session + "-fixture-" + process.pid,
    HC_SOCKET: coreSocket,
    HERDR_CORE_DIRS: dirname(core),
    HERDR_TELEMETRY: "off",
    HERDR_RELEASES_URL: "file://" + join(home, "no-releases")
  }
  const launch = (args: ReadonlyArray<string>, log: string) => Bun.spawn([...args], {
    cwd: home, env, stdin: "ignore", stdout: Bun.file(join(home, log)), stderr: "inherit"
  })
  await writeFile(join(appHome, "update-notes.json"), JSON.stringify({ last_run: version, presented: [] }))
  if (await launch(["/usr/bin/ditto", sourceBundle, bundle], "copy.log").exited !== 0) {
    throw new Error("Could not copy the native App into the fixture profile.")
  }
  signal.throwIfAborted()
  const serving = launch([core, "serve"], "core.log")
  try {
    await waitFor(() => isSocket(coreSocket), serving, signal, "The fixture core did not start on its private socket.")
    const running = launch([app], "app.log")
    try {
      await waitFor(() => isSocket(appSocket), running, signal, "The fixture App did not start on its private socket.")
      const holder = Bun.spawnSync(["/usr/sbin/lsof", "-a", "-p", String(running.pid), "-t", appSocket], { env })
      if (holder.exitCode !== 0 || holder.stdout.toString().trim() !== String(running.pid)) {
        throw new Error("The fixture App does not own its private socket.")
      }
      await waitFor(
        async () => coreIsolated(running.pid, serving.pid, coreSocket, join(loginHome, ".local/state/herdr-core")),
        running, signal, "The fixture App did not connect to its private core."
      )
      const call = async (...args: ReadonlyArray<string>): Promise<void> => {
        signal.throwIfAborted()
        if (await launch([app, ...args], "control.log").exited !== 0) throw new Error("The fixture App refused " + args[0] + ".")
      }
      await call("do", "layout.switch", "--name", "orc")
      if (capture) {
        const ready = Bun.file(join(appHome, "fixture-ready"))
        await waitFor(() => ready.exists(), running, signal, "The App did not confirm the requested theme and fixture reads.")
        await call("shot", join(home, "shot.png"))
      } else {
        while (running.exitCode === null && !signal.aborted) await Bun.sleep(200)
        signal.throwIfAborted()
        if (running.exitCode !== 0) throw new Error("The fixture App exited unsuccessfully.")
      }
    } finally {
      await stop(running)
    }
  } finally {
    await stop(serving)
  }
}

const [home, bundle, core, version, session, mode] = process.argv.slice(2)
if (!home || !bundle || !core || !version || !session || (mode !== "open" && mode !== "capture")) {
  throw new Error("The native fixture runner needs its lab and fixture paths.")
}

const cancellation = new AbortController()
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => cancellation.abort(new Error("Fixture launch interrupted.")))
}

try {
  if (process.env["HERDR_SESSION"] !== session) throw new Error("The fixture runner is not inside its Herdr lab session.")
  await writeFile(join(home, "native-started"), "")
  await render(home, bundle, core, version, session, mode === "capture", cancellation.signal)
  await writeFile(join(home, "native-result.tmp"), "ok\n")
} catch (error) {
  await writeFile(join(home, "native-result.tmp"), error instanceof Error ? error.message : String(error))
}
await rename(join(home, "native-result.tmp"), join(home, "native-result"))
