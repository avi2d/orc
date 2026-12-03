import { stopChild } from "./fixture-core"

type Child = Pick<Bun.Subprocess, "pid" | "exitCode" | "signalCode" | "exited" | "kill">

export const waitForNativeCommand = async (
  child: Child, signal: AbortSignal, timeout: number, failure: string
): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancel = () => {}
  try {
    const interrupted = new Promise<never>((_, reject) => {
      cancel = () => reject(signal.reason)
      if (signal.aborted) cancel()
      else signal.addEventListener("abort", cancel, { once: true })
      timer = setTimeout(() => reject(new Error(failure + " timed out.")), timeout)
    })
    const code = await Promise.race([child.exited, interrupted])
    if (code !== 0) throw new Error(failure + " failed.")
  } catch (error) {
    await stopChild(child)
    throw error
  } finally {
    clearTimeout(timer)
    signal.removeEventListener("abort", cancel)
  }
}
