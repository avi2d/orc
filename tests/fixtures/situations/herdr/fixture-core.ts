import { lstat } from "node:fs/promises"
import { readOpenFiles } from "./core-isolation"

type Child = Pick<Bun.Subprocess, "pid" | "exitCode" | "signalCode" | "exited" | "kill">

type Watched = Pick<Child, "exitCode" | "signalCode">

export const coreStartupTimeout = 30_000

const isRunning = (child: Watched): boolean => child.exitCode === null && child.signalCode === null

const failure = (child: Watched, message: string): Error =>
  new Error(child.signalCode === null ? message : `${message} Signal: ${child.signalCode}.`)

export const stopChild = async (child: Child): Promise<void> => {
  if (isRunning(child)) child.kill("SIGTERM")
  await Promise.race([child.exited, Bun.sleep(2_000)])
  if (isRunning(child)) child.kill("SIGKILL")
  await child.exited
}

export const waitFor = async (
  ready: () => Promise<boolean>, child: Watched, signal: AbortSignal, message: string
): Promise<void> => {
  const deadline = Date.now() + 30_000
  while (!signal.aborted && isRunning(child) && Date.now() < deadline) {
    if (await ready()) return
    await Bun.sleep(100)
  }
  throw failure(child, message)
}

export const waitForSuccess = async (child: Watched, signal: AbortSignal, message: string): Promise<void> => {
  while (isRunning(child) && !signal.aborted) await Bun.sleep(200)
  signal.throwIfAborted()
  if (child.exitCode !== 0) throw failure(child, message)
}

export const isSocket = async (path: string): Promise<boolean> =>
  (await lstat(path).catch(() => null))?.isSocket() === true

interface CoreSocket {
  readonly owner: () => Promise<number | undefined>
  readonly stop: (pid: number) => Promise<void>
}

export const privateCoreSocket = (path: string, executable: string): CoreSocket => {
  const owner = async (): Promise<number | undefined> => {
    if (!await isSocket(path)) return undefined
    const pids = readOpenFiles(["-a", "-U", "-t", "--", path]).trim()
    if (pids === "") return undefined
    const pid = Number(pids)
    if (!/^\d+$/.test(pids) || !Number.isSafeInteger(pid) || pid <= 1 ||
      readOpenFiles(["-a", "-p", pids, "-d", "txt", "-t", "--", executable]).trim() !== pids) {
      throw new Error("The private socket is not owned by the fixture herdr-core.")
    }
    return pid
  }

  const waitForRelease = async (pid: number): Promise<boolean> => {
    const deadline = Date.now() + 2_000
    while (await owner() === pid) {
      if (Date.now() >= deadline) return false
      await Bun.sleep(100)
    }
    return true
  }

  const stop = async (pid: number): Promise<void> => {
    if (await owner() !== pid) return
    process.kill(pid, "SIGTERM")
    if (await waitForRelease(pid)) return
    if (await owner() !== pid) return
    process.kill(pid, "SIGKILL")
    if (!await waitForRelease(pid)) throw new Error("The detached fixture core did not stop.")
  }

  return { owner, stop }
}

export const withFixtureCore = async (
  start: () => Child, socket: CoreSocket, signal: AbortSignal, use: (pid: number) => Promise<void>
): Promise<void> => {
  signal.throwIfAborted()
  const serving = start()
  try {
    const deadline = Date.now() + coreStartupTimeout
    // A clean serve exit can hand off ownership before the socket is ready.
    while (Date.now() < deadline) {
      if (serving.signalCode !== null) {
        throw new Error(`The fixture core failed to start: ${serving.signalCode}.`)
      }
      if (serving.exitCode !== null && serving.exitCode !== 0) {
        throw new Error("The fixture core failed to start.")
      }
      const pid = await socket.owner()
      if (pid !== undefined) {
        signal.throwIfAborted()
        await use(pid)
        return
      }
      await Bun.sleep(100)
    }
    throw new Error("The fixture core did not start on its private socket.")
  } finally {
    try {
      await stopChild(serving)
    } finally {
      const pid = await socket.owner()
      if (pid !== undefined && pid !== serving.pid) await socket.stop(pid)
    }
  }
}
