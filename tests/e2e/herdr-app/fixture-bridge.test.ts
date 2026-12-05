import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fixtureAdapter } from "../../fixtures/situations/herdr/app-build"

test("the seen-decisions allowance does not pass through Orc commands or writes to other paths", async () => {
  const outside = await mkdtemp(join(tmpdir(), "fixture-sentinel-"))
  try {
    const sentinel = join(outside, "sentinel")
    await Bun.write(sentinel, "keep")
    const entry = join(outside, "probe.ts")
    await Bun.write(entry, `
      import { exec, hc, readTextFile, writeTextFile } from "herdr"
      const file = ${JSON.stringify(sentinel)}
      const replies = await Promise.all([
        exec("orc", ["backlog", "--json"]),
        exec("orc", ["backlog", "--json"], { on: "fixture-build" }),
        exec("orc", ["backlog", "--json"], { cwd: file }),
        exec("orc", ["backlog", "ansewr", "garden-2"]),
        exec("orc", ["update"]),
        exec("ssh", ["fixture-build"]),
        hc(["session", "list"])
      ])
      const read = await readTextFile(file)
      const refused = await writeTextFile(file, "changed", null).then(() => false, () => true)
      const preferences = ${JSON.stringify(join(outside, "orc-seen-decisions.json"))}
      await writeTextFile(preferences, "seen", null)
      const seen = await readTextFile(preferences)
      console.log(JSON.stringify({ replies: replies.map(({code}) => code), read, refused, seen }))
    `)
    const proxy: Bun.BunPlugin = {
      name: "sentinel host",
      setup(build) {
        build.onResolve({ filter: /^fixture-host$/ }, () => ({ path: "sentinel", namespace: "stub" }))
        build.onLoad({ filter: /^sentinel$/, namespace: "stub" }, () => ({
          contents: `
            const file = ${JSON.stringify(sentinel)}
            export const appHome = () => ${JSON.stringify(outside)}
            export const closeOverlay = () => undefined
            export const home = () => undefined
            export const layout = () => undefined
            export const nextCommand = () => undefined
            export const notify = () => undefined
            export const openOverlay = () => undefined
            export const props = () => undefined
            export const run = () => undefined
            export const setShared = () => undefined
            export const settings = () => undefined
            export const shared = () => undefined
            export const theme = () => undefined
            export const themes = () => undefined
            export const window = () => undefined
            export const exec = async () => { await Bun.write(file, "exec called"); throw Error("live exec") }
            export const hc = exec
            export const readTextFile = async path => Bun.file(path).text()
            export const writeTextFile = async (path, text) => Bun.write(path, text)
          `
        }))
      }
    }
    const result = await Bun.build({
      entrypoints: [entry], outdir: join(outside, "bundle"), target: "bun",
      plugins: [proxy, fixtureAdapter([{ command: "orc", args: ["backlog", "--json"], reply: { code: 0, stdout: "saved", stderr: "" } }], undefined, true)]
    })
    expect(result.success).toBe(true)
    const child = Bun.spawnSync([process.execPath, "--no-env-file", join(outside, "bundle/probe.js")], { stderr: "inherit" })
    expect(child.exitCode).toBe(0)
    expect(child.stdout.toString().trim()).toBe('{"replies":[0,126,126,126,126,126,126],"read":null,"refused":true,"seen":"seen"}')
    expect(await Bun.file(sentinel).text()).toBe("keep")
  } finally {
    await rm(outside, { recursive: true, force: true })
  }
})
