import { access, realpath, symlink } from "node:fs/promises"
import { basename, delimiter, dirname, join } from "node:path"
import { fixtureEnv } from "../home"

const scratchApp = join(import.meta.dir, "../../../../packages/herdr-app/scripts/with-scratch-app.sh")
const frame = join(import.meta.dir, "native-frame.ts")

const need = (name: string): string => {
  const path = Bun.which(name)
  if (path === null) throw new Error("Install " + name + " to open the fixture App.")
  return path
}

interface NativeTools {
  readonly bundle: string
  readonly coreDir: string
  readonly jq: string
}

export const nativeTools = async (): Promise<NativeTools> => {
  if (process.platform !== "darwin") {
    throw new Error("The fixture App needs macOS with the native Herdr App and herdr-core installed.")
  }
  const bundle = await realpath(process.env["HERDR_APP_BUNDLE"] ?? "/Applications/Herdr.app")
  const coreDir = process.env["HERDR_CORE_DIRS"] ?? dirname(need("herdr-core"))
  if (coreDir.includes(delimiter)) throw new Error("Set HERDR_CORE_DIRS to one directory for the fixture.")
  const core = await realpath(join(coreDir, "herdr-core"))
  if (basename(core) !== "herdr-core") throw new Error("The fixture needs herdr-core, not the Herdr CLI.")
  await access(join(bundle, "Contents/MacOS/Herdr"))
  await access(core)
  return { bundle, coreDir: dirname(core), jq: need("jq") }
}

export const openNative = async (
  home: string, tools: NativeTools, capture: boolean
): Promise<void> => {
  const socket = join(home, "core.sock")
  const appSocket = join(home, ".config/herdr-app/herdr-app.sock")
  if (Buffer.byteLength(appSocket) > 103) throw new Error("Set TMPDIR to a shorter scratch path for the fixture App sockets.")
  await symlink(tools.jq, join(home, "bin/jq"))
  const child = Bun.spawn(["/bin/bash", scratchApp, process.execPath, "--no-env-file", frame, ...(capture ? ["capture"] : [])], {
    cwd: home,
    env: {
      ...fixtureEnv(home),
      PATH: [join(home, "bin"), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(delimiter),
      HC_SESSION: "fm-lab-" + basename(home),
      HC_SOCKET: socket,
      HERDR_APP_BUNDLE: tools.bundle,
      HERDR_CORE_DIRS: tools.coreDir
    },
    stdin: "inherit", stdout: "inherit", stderr: "inherit"
  })
  const interrupt = () => { child.kill("SIGINT") }
  const terminate = () => { child.kill("SIGTERM") }
  process.on("SIGINT", interrupt)
  process.on("SIGTERM", terminate)
  try {
    if (await child.exited !== 0) throw new Error("The scratch Herdr App did not finish successfully.")
  } finally {
    process.off("SIGINT", interrupt)
    process.off("SIGTERM", terminate)
  }
}
