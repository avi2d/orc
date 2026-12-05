import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fixtureAdapter } from "../../fixtures/situations/herdr/app-build"
import { unknownReadsFile } from "../../fixtures/situations/routes"

for (const seenDecisions of [undefined, false, true]) {
  test(`the ${seenDecisions === undefined ? "default" : seenDecisions ? "opted-in" : "opted-out"} adapter does not grant unapproved profile or command access`, async () => {
    const outside = await mkdtemp(join(tmpdir(), "fixture-sentinel-"))
    try {
      const sentinel = join(outside, "sentinel")
      await Bun.write(sentinel, "keep")
      const reportPath = "/fixture/report.md"
      const report = "# Saved report"
      const preferences = join(outside, "orc-seen-decisions.json")
      await Bun.write(preferences, "unseen")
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
        const savedReport = await readTextFile(${JSON.stringify(reportPath)})
        const refused = await writeTextFile(file, "changed", null).then(() => false, () => true)
        const preferences = ${JSON.stringify(preferences)}
        const before = await readTextFile(preferences)
        const preferencesRefused = await writeTextFile(preferences, "seen", null).then(() => false, () => true)
        const seen = await readTextFile(preferences)
        console.log(JSON.stringify({ replies: replies.map(({code}) => code), read, savedReport, refused, before, preferencesRefused, seen }))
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
        plugins: [proxy, fixtureAdapter([{ command: "orc", args: ["backlog", "--json"], reply: { code: 0, stdout: "saved", stderr: "" } }], undefined, [], false, seenDecisions, { [reportPath]: report })]
      })
      expect(result.success).toBe(true)
      const child = Bun.spawnSync([process.execPath, "--no-env-file", join(outside, "bundle/probe.js")], { stderr: "inherit" })
      expect(child.exitCode).toBe(0)
      expect(JSON.parse(child.stdout.toString())).toEqual({
        replies: [0, 126, 126, 126, 126, 126, 126], read: null, savedReport: report, refused: true,
        before: seenDecisions ? "unseen" : null, preferencesRefused: !seenDecisions, seen: seenDecisions ? "seen" : null
      })
      expect(await Bun.file(sentinel).text()).toBe("keep")
      expect(await Bun.file(preferences).text()).toBe(seenDecisions ? "seen" : "unseen")
      const recorded: unknown = JSON.parse(await Bun.file(join(outside, unknownReadsFile)).text())
      expect(new Set(Array.isArray(recorded) ? recorded : [])).toEqual(new Set([
        '["orc","backlog","--json"]',
        '["orc","backlog","ansewr","garden-2"]',
        '["orc","update"]',
        '["ssh","fixture-build"]'
      ]))
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })
}
