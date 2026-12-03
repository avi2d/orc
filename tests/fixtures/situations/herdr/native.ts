import { access, realpath } from "node:fs/promises"
import { basename, delimiter, dirname, join } from "node:path"
import { runInLab, type FixtureLab } from "./lab"

const frame = join(import.meta.dir, "native-frame.ts")

const need = (name: string): string => {
  const path = Bun.which(name)
  if (path === null) throw new Error("Install " + name + " to open the fixture App.")
  return path
}

interface NativeTools {
  readonly bundle: string
  readonly core: string
  readonly version: string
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
  const version = Bun.spawnSync(["/usr/bin/plutil", "-extract", "CFBundleShortVersionString", "raw", "-o", "-", join(bundle, "Contents/Info.plist")])
  if (version.exitCode !== 0) throw new Error("Cannot read the Herdr App version.")
  return { bundle, core, version: version.stdout.toString().trim() }
}

const macSocketPathLimit = 103

export const fitsNativeSockets = (home: string): boolean =>
  Buffer.byteLength(join(home, ".config/herdr-app/herdr-app.sock")) <= macSocketPathLimit

export const openNative = (home: string, tools: NativeTools, lab: FixtureLab, capture: boolean): Promise<void> =>
  runInLab(lab, home, [
    process.execPath, "--no-env-file", frame, home, tools.bundle, tools.core, tools.version, lab.session, capture ? "capture" : "open",
    process.env["XDG_STATE_HOME"] ?? ""
  ], capture)
