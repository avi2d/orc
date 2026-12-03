import { access, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { isAbsolute, join } from "node:path"
import { Schema } from "effect"
import { coreStartupTimeout } from "./fixture-core"

type HostEnv = Readonly<Record<string, string | undefined>>

const sessionName = /^fm-lab-[a-zA-Z0-9][a-zA-Z0-9_-]*$/
const readSessions = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  sessions: Schema.Array(Schema.Struct({ name: Schema.String, default: Schema.Boolean, running: Schema.Boolean }))
})))
const readWorkspace = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  result: Schema.Struct({
    workspace: Schema.Struct({ workspace_id: Schema.String }),
    root_pane: Schema.Struct({ pane_id: Schema.String })
  })
})))

export interface FixtureLab {
  readonly session: string
  readonly run: (...args: ReadonlyArray<string>) => Promise<string>
}

export const fixtureLab = async (host: HostEnv = process.env): Promise<FixtureLab> => {
  const helper = host["HERDR_LAB_HELPER"]
  const session = host["HERDR_LAB_SESSION"]
  if (helper === undefined || !isAbsolute(helper) || session === undefined || !sessionName.test(session)) {
    throw new Error("Set HERDR_LAB_HELPER to the lab helper's absolute path and HERDR_LAB_SESSION to a provisioned fm-lab session.")
  }
  const state = host["FM_HERDR_LAB_STATE_DIR"] || join(host["TMPDIR"] || tmpdir(), "fm-herdr-lab-" + process.getuid?.())
  await access(join(state, session + ".fleet-state.json")).catch(() => {
    throw new Error("The fixture needs the fleet-state record from lab provisioning.")
  })
  const run = async (...args: ReadonlyArray<string>): Promise<string> => {
    const child = Bun.spawn([helper, "run", session, ...args], { stdout: "pipe", stderr: "inherit" })
    const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
    if (code !== 0) throw new Error("The lab refused " + args.slice(0, 2).join(" ") + ".")
    return stdout
  }
  const matches = readSessions(await run("session", "list", "--json")).sessions.filter((entry) => entry.name === session)
  if (matches.length !== 1 || matches[0].default || !matches[0].running) {
    throw new Error("The fixture needs a running non-default Herdr lab session.")
  }
  return { session, run }
}

const shellQuote = (word: string): string => {
  if (Array.from({ length: word.length }, (_, index) => word.charCodeAt(index)).some((code) => code < 0x20 || code === 0x7f)) throw new Error("The lab command cannot contain control characters.")
  return "'" + word.replaceAll("'", "'\"'\"'") + "'"
}

export const runInLab = async (lab: FixtureLab, home: string, args: ReadonlyArray<string>, capture: boolean): Promise<void> => {
  const command = '/usr/bin/env -i HERDR_SESSION="$HERDR_SESSION" ' + args.map(shellQuote).join(" ")
  const { result: { workspace, root_pane: pane } } = readWorkspace(
    await lab.run("workspace", "create", "--no-focus", "--label", "Orc fixture", "--cwd", home)
  )
  const resultPath = join(home, "native-result")
  const result = Bun.file(resultPath)
  const started = Bun.file(join(home, "native-started"))
  const deadline = Date.now() + 20_000
  const interrupt = new AbortController()
  const cancel = () => interrupt.abort()
  process.on("SIGINT", cancel)
  process.on("SIGTERM", cancel)
  try {
    await lab.run("pane", "run", pane.pane_id, command)
    while (!(await started.exists()) && !(await result.exists()) && !interrupt.signal.aborted && Date.now() < deadline) {
      await Bun.sleep(100)
    }
    if (!(await started.exists()) && !(await result.exists()) && !interrupt.signal.aborted) {
      throw new Error("The fixture runner did not start in the lab pane.")
    }
    if (!capture && !interrupt.signal.aborted) console.log("Opening a read-only fixture. Quit the fixture App to discard it.")
    while (!(await result.exists()) && !interrupt.signal.aborted) await Bun.sleep(100)
    if (interrupt.signal.aborted) throw new Error("Fixture launch interrupted.")
    const receipt = await readFile(resultPath, "utf8")
    if (receipt !== "ok\n") throw new Error(receipt.trim())
  } finally {
    process.off("SIGTERM", cancel)
    process.off("SIGINT", cancel)
    await lab.run("workspace", "close", workspace.workspace_id)
    const cleanupDeadline = Date.now() + coreStartupTimeout + 10_000
    while (await started.exists() && !(await result.exists()) && Date.now() < cleanupDeadline) await Bun.sleep(100)
  }
}
