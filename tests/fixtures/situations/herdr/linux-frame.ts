import { copyFile, readFile, rename, writeFile } from "node:fs/promises"
import { userInfo } from "node:os"
import { dirname, join } from "node:path"
import { stopChild } from "./fixture-core"

const launcher = join(import.meta.dir, "../../../../packages/herdr-app/scripts/with-scratch-app-linux.sh")
const capture = `
set -euo pipefail
for ((poll=0; poll<150; poll++)); do
  if [[ -f "$HERDR_APP_HOME/fixture-ready" && $(<"$HERDR_APP_HOME/fixture-ready") == "$SCRATCH_APP_THEME" ]]; then
    timeout 5s "$SCRATCH_APP_BIN" status > "$SCRATCH_APP_OUTPUT/status.json"
    jq -e '.layout == "orc" and .errors == [] and .overlays == []' "$SCRATCH_APP_OUTPUT/status.json" >/dev/null
    timeout 5s "$SCRATCH_APP_BIN" shot "$SCRATCH_APP_OUTPUT/shot.png"
    printf '%s' "$SCRATCH_APP_VERSION" > "$SCRATCH_APP_OUTPUT/version"
    exit 0
  fi
  sleep .2
done
timeout 5s "$SCRATCH_APP_BIN" status > "$SCRATCH_APP_OUTPUT/status.json" || true
exit 1
`

const render = async (home: string, theme: "graphite" | "paper", signal: AbortSignal): Promise<void> => {
  signal.throwIfAborted()
  const out = join(home, "capture")
  const child = Bun.spawn([launcher, "--output", out, "--theme", theme, "--timeout", "90", "--", "/bin/bash", "-c", capture], {
    cwd: home,
    env: {
      HOME: userInfo().homedir,
      PATH: [dirname(process.execPath), "/usr/local/bin", "/usr/bin", "/bin"].join(":"),
      TMPDIR: join(home, "tmp"),
      ORC_SCRATCH_FIXTURE_APP: join(home, ".config/herdr-app")
    },
    stdin: "ignore",
    stdout: "inherit",
    stderr: "inherit"
  })
  const stop = () => { child.kill("SIGTERM") }
  signal.addEventListener("abort", stop, { once: true })
  try {
    const code = await child.exited
    signal.throwIfAborted()
    if (code !== 0) {
      const status = await readFile(join(out, "status.json"), "utf8").catch(() => "")
      throw new Error(status === "" ? "The Linux fixture launcher could not complete the capture." :
        "The Linux App did not confirm the requested scene. App status: " + status.trim())
    }
    await copyFile(join(out, "shot.png"), join(home, "shot.png"))
    await copyFile(join(out, "version"), join(home, "app-version"))
  } finally {
    signal.removeEventListener("abort", stop)
    await stopChild(child)
  }
}

const [home, session, theme] = process.argv.slice(2)
if (!home || !session || (theme !== "graphite" && theme !== "paper")) throw new Error("The Linux fixture runner needs its lab and fixture paths.")

const cancellation = new AbortController()
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => cancellation.abort(new Error("Fixture launch interrupted.")))
}

try {
  if (process.env["HERDR_SESSION"] !== session) throw new Error("The fixture runner is not inside its Herdr lab session.")
  await writeFile(join(home, "native-started"), "")
  await render(home, theme, cancellation.signal)
  await writeFile(join(home, "native-result.tmp"), "ok\n")
} catch (error) {
  await writeFile(join(home, "native-result.tmp"), error instanceof Error ? error.message : String(error))
}
await rename(join(home, "native-result.tmp"), join(home, "native-result"))
