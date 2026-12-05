import { copyFile, readFile, writeFile } from "node:fs/promises"
import { userInfo } from "node:os"
import { dirname, join } from "node:path"
import { runFrame } from "./frame-result"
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

const nativeProfile = "/lab/home/.config/herdr-app"
const caseCommand = ["/lab/bin/bun", "--no-env-file", nativeProfile + "/case-driver.js", nativeProfile + "/reply.json"]

const render = async (
  home: string, theme: "graphite" | "paper", signal: AbortSignal, mode: "case" | "reject" | undefined, archives: string | undefined
): Promise<void> => {
  signal.throwIfAborted()
  const out = join(home, "capture")
  const child = Bun.spawn([launcher, "--output", out, "--theme", theme, "--timeout", "90", "--",
    ...(mode ? [...caseCommand, mode] : ["/bin/bash", "-c", capture])], {
    cwd: home,
    env: {
      HOME: userInfo().homedir,
      PATH: [dirname(process.execPath), "/usr/local/bin", "/usr/bin", "/bin"].join(":"),
      TMPDIR: join(home, "tmp"),
      ORC_SCRATCH_FIXTURE_APP: join(home, ".config/herdr-app"),
      ...(archives === undefined ? {} : { ORC_SCRATCH_FIXTURE_ARCHIVES: archives })
    },
    stdin: "ignore",
    stdout: "inherit",
    stderr: Bun.file(join(home, "launcher-stderr"))
  })
  const stop = () => { child.kill("SIGTERM") }
  signal.addEventListener("abort", stop, { once: true })
  try {
    const code = await child.exited
    if (code === 90) {
      await writeFile(join(home, "fleet-guard-failed"), "")
      throw new Error("The scratch App fleet guard failed.")
    }
    signal.throwIfAborted()
    if (mode !== undefined) {
      if (code !== 0) throw new Error("The Linux native case did not pass.")
      return
    }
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

const args: (string | undefined)[] = process.argv.slice(2)
const [home, session, theme, mode, archives] = args
if (!home || !session || (theme !== "graphite" && theme !== "paper") || (mode !== undefined && mode !== "case" && mode !== "reject")) {
  throw new Error("The Linux fixture runner needs its lab and fixture paths.")
}

await runFrame(home, session, (signal) => render(home, theme, signal, mode, archives))
