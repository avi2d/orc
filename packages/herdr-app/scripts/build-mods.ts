import { cp, mkdir, rm } from "node:fs/promises"
import { appKeys } from "../src/workspace-shortcuts"

const root = `${import.meta.dir}/..`
const appModules = ["gpui-kit", "gpui-base", "herdr"]

interface BuildOptions {
  readonly plugins?: Bun.BuildConfig["plugins"]
  readonly omit?: ReadonlySet<string>
}

export const buildMods = async (out: string, options: BuildOptions = {}): Promise<void> => {
  await rm(out, { recursive: true, force: true })
  for await (const entry of new Bun.Glob("*/main.ts").scan({ cwd: `${root}/mods` })) {
    const mod = entry.slice(0, entry.indexOf("/"))
    if (options.omit?.has(mod)) continue
    const source = `${root}/mods/${mod}`
    const destination = `${out}/mods/${mod}`
    await mkdir(destination, { recursive: true })
    const result = await Bun.build({
      entrypoints: [`${root}/mods/${entry}`],
      outdir: destination, naming: "main.js", format: "esm", target: "browser",
      external: options.plugins === undefined ? appModules : ["gpui-kit", "gpui-base"],
      ...(options.plugins === undefined ? {} : { plugins: options.plugins })
    })
    if (!result.success) throw new Error(result.logs.map((log) => log.message).join("\n"))
    await cp(`${source}/mod.json`, `${destination}/mod.json`)
    for (const [folder, asset] of [["fonts", "OFL.txt"], ["icons", "LICENSE-Lucide.txt"], ["references", "button-light.png"]]) {
      if (await Bun.file(`${source}/${folder}/${asset}`).exists()) {
        await cp(`${source}/${folder}`, `${destination}/${folder}`, { recursive: true })
      }
    }
  }
  await cp(`${root}/layouts`, `${out}/layouts`, { recursive: true })
  await Bun.write(`${out}/keys.json`, JSON.stringify(appKeys, null, 2) + "\n")
}
