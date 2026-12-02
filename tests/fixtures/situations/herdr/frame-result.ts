import { rename, writeFile } from "node:fs/promises"
import { join } from "node:path"

export const runFrame = async (home: string, session: string, render: (signal: AbortSignal) => Promise<void>): Promise<void> => {
  const cancellation = new AbortController()
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => cancellation.abort(new Error("Fixture launch interrupted.")))
  }
  try {
    if (process.env["HERDR_SESSION"] !== session) throw new Error("The fixture runner is not inside its Herdr lab session.")
    await writeFile(join(home, "native-started"), "")
    await render(cancellation.signal)
    await writeFile(join(home, "native-result.tmp"), "ok\n")
  } catch (error) {
    await writeFile(join(home, "native-result.tmp"), error instanceof Error ? error.message : String(error))
  }
  await rename(join(home, "native-result.tmp"), join(home, "native-result"))
}
