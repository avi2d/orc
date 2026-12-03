import { expect, test } from "bun:test"
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect } from "effect"
import { herdrAppSourceDir, installApp, readyBundledApp } from "../../../packages/run/src/features/installing-the-app/index"

test("installs Chat and Backlog as the first two Orc tabs without docking the gallery", async () => {
  const root = await mkdtemp(join(tmpdir(), "orc-app-test-"))
  try {
    const bundled = join(root, "dist", "herdr-app")
    const home = join(root, "home")
    await mkdir(home, { recursive: true })
    await writeFile(join(home, "keys.json"), "{}")
    const ready = await Effect.runPromise(readyBundledApp(herdrAppSourceDir(), bundled).pipe(Effect.provide(BunServices.layer)))
    const result = await Effect.runPromise(installApp(ready, home).pipe(Effect.provide(BunServices.layer)))
    const mods = ["orc-agents", "orc-board", "orc-changes", "orc-chat", "orc-design-system", "orc-inbox", "orc-keybindings", "orc-resources", "orc-settings", "orc-tabs", "orc-task"]
    expect(result.mods).toEqual(mods)
    expect(result.layouts).toEqual(["orc-design-system.json", "orc.json", "orc.svg"])
    const definitions = ["orc-chat", "orc-board", "orc-resources", "orc-agents", "orc-inbox", "orc-settings"]
    const select = (child: string) => ({ command: "layout.select", args: { stack: "orc-views", child } })
    const shortcuts = {
      "cmd-1": "orc-tabs.chat", "ctrl-1": "orc-tabs.chat",
      "cmd-2": select("orc-board"), "ctrl-2": select("orc-board"),
      "cmd-3": select("orc-agents"), "ctrl-3": select("orc-agents"),
      "cmd-shift-m": select("orc-resources"), "ctrl-shift-m": select("orc-resources"),
      "cmd-shift-i": select("orc-inbox"), "ctrl-shift-i": select("orc-inbox"),
      "cmd-shift-,": select("orc-settings"), "ctrl-shift-,": select("orc-settings"),
      "ctrl-<": select("orc-settings"),
      "cmd-shift-h": "orc-tabs.keybindings", "ctrl-shift-h": "orc-tabs.keybindings"
    }
    expect(result.added.map(({ section, key }) => section + "/" + key).sort())
      .toEqual(Object.keys(shortcuts).map(key => "layout:orc/" + key).sort())
    expect((await readdir(join(home, "mods"))).sort()).toEqual(mods)
    const layout: unknown = JSON.parse(await readFile(join(home, "layouts", "orc.json"), "utf8"))
    expect(layout).toMatchObject({ active: "orc-chat", children: definitions.map((id) => ({ id })) })
    const gallery: unknown = JSON.parse(await readFile(join(home, "mods", "orc-design-system", "mod.json"), "utf8"))
    expect(gallery).toMatchObject({ place: "none" })
    expect((await readdir(join(home, "layouts"))).sort()).toEqual(["orc-design-system.json", "orc.json", "orc.svg"])
    const keys: unknown = JSON.parse(await readFile(join(home, "keys.json"), "utf8"))
    expect(keys).toEqual({ "layout:orc": shortcuts })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 30000)

test("does not install a build whose sources fail to compile", async () => {
  const root = await mkdtemp(join(tmpdir(), "orc-app-test-"))
  try {
    const source = join(root, "source")
    await mkdir(join(source, "scripts"), { recursive: true })
    await mkdir(join(source, "mods", "orc-board"), { recursive: true })
    await mkdir(join(source, "layouts"), { recursive: true })
    await copyFile(join(import.meta.dir, "../../../packages/herdr-app/scripts/build.ts"), join(source, "scripts", "build.ts"))
    await writeFile(join(source, "mods", "orc-board", "main.ts"), "export const = ;")
    await writeFile(join(source, "mods", "orc-board", "mod.json"), "{}")
    await writeFile(join(source, "layouts", "orc.json"), "{}")
    await writeFile(join(source, "keys.json"), "{}")
    const error = await Effect.runPromise(readyBundledApp(source, join(root, "dist")).pipe(Effect.flip, Effect.provide(BunServices.layer)))
    expect(error.detail).toContain("cannot build the Herdr App files")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 30000)
