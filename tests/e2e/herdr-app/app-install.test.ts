import { expect, test } from "bun:test"
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect } from "effect"
import { herdrAppSourceDir, installApp, readyBundledApp } from "../../../packages/run/src/features/installing-the-app/index"

test("installs Settings as an Orc tab without docking the gallery on first launch", async () => {
  const root = await mkdtemp(join(tmpdir(), "orc-app-test-"))
  try {
    const bundled = join(root, "dist", "herdr-app")
    const home = join(root, "home")
    await mkdir(home, { recursive: true })
    await writeFile(join(home, "keys.json"), "{}")
    const ready = await Effect.runPromise(readyBundledApp(herdrAppSourceDir(), bundled).pipe(Effect.provide(BunServices.layer)))
    const result = await Effect.runPromise(installApp(ready, home).pipe(Effect.provide(BunServices.layer)))
    const mods = ["orc-agents", "orc-board", "orc-changes", "orc-design-system", "orc-drawer", "orc-inbox", "orc-resources", "orc-settings", "orc-tabs", "orc-task"]
    expect(result.mods).toEqual(mods)
    expect(result.layouts).toEqual(["orc-design-system.json", "orc.json", "orc.svg"])
    expect(result.added).toEqual([
      { section: "layout:orc", key: "cmd-1" },
      { section: "layout:orc", key: "cmd-2" },
      { section: "layout:orc", key: "cmd-3" },
      { section: "layout:orc", key: "cmd-4" },
      { section: "layout:orc", key: "cmd-5" },
      { section: "layout:orc", key: "ctrl-1" },
      { section: "layout:orc", key: "ctrl-2" },
      { section: "layout:orc", key: "ctrl-3" },
      { section: "layout:orc", key: "ctrl-4" },
      { section: "layout:orc", key: "ctrl-5" },
      { section: "layout:orc", key: "cmd-k" }
    ])
    expect((await readdir(join(home, "mods"))).sort()).toEqual(mods)
    const layout: unknown = JSON.parse(await readFile(join(home, "layouts", "orc.json"), "utf8"))
    expect(layout).toMatchObject({
      active: "orc-board",
      children: expect.arrayContaining([{ id: "orc-settings", type: "block", content: { mod: "orc-settings" } }])
    })
    const gallery: unknown = JSON.parse(await readFile(join(home, "mods", "orc-design-system", "mod.json"), "utf8"))
    expect(gallery).toMatchObject({ place: "none" })
    expect((await readdir(join(home, "layouts"))).sort()).toEqual(["orc-design-system.json", "orc.json", "orc.svg"])
    const keys: unknown = JSON.parse(await readFile(join(home, "keys.json"), "utf8"))
    expect(keys).toEqual({
      "layout:orc": {
        "cmd-1": { command: "layout.select", args: { stack: "orc-views", child: "orc-board" } },
        "cmd-2": { command: "layout.select", args: { stack: "orc-views", child: "orc-resources" } },
        "cmd-3": { command: "layout.select", args: { stack: "orc-views", child: "orc-agents" } },
        "cmd-4": { command: "layout.select", args: { stack: "orc-views", child: "orc-inbox" } },
        "cmd-5": { command: "layout.select", args: { stack: "orc-views", child: "orc-settings" } },
        "ctrl-1": { command: "layout.select", args: { stack: "orc-views", child: "orc-board" } },
        "ctrl-2": { command: "layout.select", args: { stack: "orc-views", child: "orc-resources" } },
        "ctrl-3": { command: "layout.select", args: { stack: "orc-views", child: "orc-agents" } },
        "ctrl-4": { command: "layout.select", args: { stack: "orc-views", child: "orc-inbox" } },
        "ctrl-5": { command: "layout.select", args: { stack: "orc-views", child: "orc-settings" } },
        "cmd-k": "orc-drawer.toggle"
      }
    })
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
