import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { fixtureAdapter } from "../../fixtures/situations/herdr/app-build"
import { unknownReadsFile } from "../../fixtures/situations/routes"

const probe = async (body: string, check: (output: string, home: string) => Promise<void>, saved = true) => {
  const home = await mkdtemp(join(process.cwd(), ".fixture-chat-"))
  try {
    const proxy: Bun.BunPlugin = {
      name: "chat boundary host",
      setup(build) {
        build.onResolve({ filter: /^fixture-chat-probe$/ }, () => ({ path: "probe", namespace: "chat-probe" }))
        build.onLoad({ filter: /^probe$/, namespace: "chat-probe" }, () => ({
          contents: body, loader: "ts", resolveDir: process.cwd()
        }))
        build.onResolve({ filter: /^fixture-host$/ }, () => ({ path: "host", namespace: "chat-probe" }))
        build.onLoad({ filter: /^host$/, namespace: "chat-probe" }, () => ({
          contents: `
            export const calls = { exec: [], hc: [], read: [], write: [] }
            export const appHome = () => ${JSON.stringify(home)}
            export const closeOverlay = () => undefined
            export const home = () => "/unapproved-home"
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
            const reply = stdout => ({ code: 0, stdout, stderr: "" })
            let saved = ${saved ? '"drawer-1.jsonl"' : '""'}
            export const exec = async (command, args) => {
              calls.exec.push([command, ...args])
              return reply(command === "sh" ? "321" : command === "ls" ? saved : "")
            }
            let exists = false
            let live = false
            export const finish = () => { live = false }
            export const hc = async args => {
              calls.hc.push(args)
              if (args[0] === "run") {
                exists = true
                live = true
                return reply(JSON.stringify({ address: "fixture-terminal" }))
              }
              if (args[0] === "kill") live = false
              if (args[0] === "rm") exists = false
              return reply(JSON.stringify(exists && args[1] === "fixture-terminal"
                ? { state: live ? "live" : "finished" } : { error: { kind: "not_found" } }))
            }
            export const readTextFile = async path => { calls.read.push(path); return Bun.file(path).text() }
            export const writeTextFile = async (path, text) => {
              calls.write.push(path)
              if (path.endsWith(".jsonl")) saved = path.slice(path.lastIndexOf("/") + 1)
              await Bun.write(path, text)
            }
          `,
          loader: "ts"
        }))
      }
    }
    const result = await Bun.build({
      entrypoints: ["fixture-chat-probe"], target: "bun",
      plugins: [proxy, fixtureAdapter([], undefined, [], false, false, {}, true)]
    })
    expect(result.success).toBe(true)
    const output = result.outputs.at(0)
    if (output === undefined) throw new Error("The chat boundary probe did not build.")
    const child = Bun.spawnSync([process.execPath, "--no-env-file", "--eval", await output.text()], { stderr: "inherit" })
    expect(child.exitCode).toBe(0)
    await check(child.stdout.toString().trim(), home)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

test("chat mode refuses unrelated argv instead of forwarding same-named host commands", () => probe(`
  import { exec, hc, home, readTextFile, writeTextFile } from "herdr"
  import { calls } from "fixture-host"
  const folder = home() + "/.orc/chat"
  const session = folder + "/drawer-1.jsonl"
  const lease = session + ".2.1.open"
  const launch = ["run", "--bg", "--json", "--no-parent", "--name", "orc-chat-pane", "--cwd", home(),
    "--", "env", "ORC_CHAT_DRAWER_LEASE=" + lease, "orc", "chat", "--session", session]
  const denied = [
    ["mkdir", ["-p", "/unapproved"]],
    ["ls", ["-1", "/unapproved"]],
    ["sh", ["-c", "echo unapproved"]],
    ["rm", ["-f", "/unapproved"]],
    ["mkdir", ["-p", folder, "/unapproved"]],
    ["rm", ["-f", session]],
    ["rm", ["-f", folder + "/../drawer-1.jsonl.2.1.open"]],
    ["rm", ["-f", folder + "/drawer-1.jsonl.2.1.open/../../unapproved"]],
    ["ls", ["-1", folder], {}],
    ["mkdir", ["-p", folder], { cwd: "/unapproved" }],
    ["sh", ["-c", "echo $PPID"], { on: "unapproved" }]
  ]
  const deniedCore = [
    ["session", "list"],
    ["run", "--", "sh", "-c", "echo unapproved"],
    ["get", "fixture-terminal", "--json", "--unexpected"],
    [...launch.slice(0, 12), "update", ...launch.slice(13)],
    [...launch, "--unexpected"],
    [...launch.slice(0, 14), folder + "/../drawer-1.jsonl"]
  ]
  const codes = []
  for (const [command, args, options] of denied) codes.push((await exec(command, args, options)).code)
  for (const args of deniedCore) codes.push((await hc(args)).code)
  const escaped = folder + "/../drawer-1.jsonl"
  const read = await readTextFile(escaped).catch(() => "unexpected read error")
  const refused = await writeTextFile(escaped, "unapproved", null).then(() => false, () => true)
  console.log(JSON.stringify({ codes, read, refused, calls }))
`, async (output, home) => {
  const observed: unknown = JSON.parse(output)
  expect(observed).toEqual({
    codes: Array(17).fill(126), read: null, refused: true,
    calls: { exec: [], hc: [], read: [], write: Array(17).fill(join(home, unknownReadsFile)) }
  })
  const recorded: unknown = JSON.parse(await Bun.file(join(home, unknownReadsFile)).text())
  expect(recorded).toEqual(expect.arrayContaining([
    '["mkdir","-p","/unapproved"]',
    '["ls","-1","/unapproved"]',
    '["sh","-c","echo unapproved"]',
    '["rm","-f","/unapproved"]',
    '["hc","session","list"]'
  ]))
}))

for (const saved of [true, false]) {
  test(`chat lifecycle with ${saved ? "saved" : "new"} turns resumes and cleans up instead of refusing required calls`, () => probe(`
  import { exec, hc, home, writeTextFile } from "herdr"
  import { calls, finish } from "fixture-host"
  import { chatTerminal, endPreviousReleaseChat } from "./packages/herdr-app/src/chat-terminal"
  import { ChatSession } from "./packages/herdr-app/src/chat-session"
  const terminal = chatTerminal({
    exec, hc, sleep: async () => { throw Error("Unexpected wait") },
    write: (path, text) => writeTextFile(path, text, null)
  }, home(), "orc-chat-pane")
  await endPreviousReleaseChat(hc, null)
  const session = new ChatSession(terminal)
  const first = await session.open()
  if (first === null) throw Error("Chat did not open")
  const live = await session.live(first)
  await endPreviousReleaseChat(hc, { address: first.address })
  const resumed = await session.open()
  if (resumed === null) throw Error("Chat did not resume")
  const resumedLive = await session.live(resumed)
  finish()
  await session.dispose()
  console.log(JSON.stringify({
    live, resumedLive, sameSession: resumed.session === first.session, newLease: resumed.lease !== first.lease,
    exec: calls.exec, core: calls.hc
  }))
`, async (output, home) => {
  const folder = home + "/chat-home/.orc/chat"
  expect(JSON.parse(output)).toMatchObject({
    live: true, resumedLive: true, sameSession: true, newLease: true,
    exec: expect.arrayContaining([
      ["mkdir", "-p", folder], ["ls", "-1", folder], ["sh", "-c", "echo $PPID"],
      ["rm", "-f", expect.stringMatching(/drawer-[0-9]+[.]jsonl[.][0-9]+[.][0-9]+[.]open$/)]
    ]),
    core: expect.arrayContaining([
      ["get", "orc-chat", "--json"], ["kill", "fixture-terminal", "--json"], ["rm", "fixture-terminal", "--json"],
      ["run", "--bg", "--json", "--no-parent", "--name", "orc-chat-pane", "--cwd", home + "/chat-home", "--", "env",
        expect.stringContaining("ORC_CHAT_DRAWER_LEASE=" + folder + "/drawer-"),
        "/lab/bin/bun", "--no-env-file", home + "/fake-chat.js", "chat", "--session",
        saved ? folder + "/drawer-1.jsonl" : expect.stringMatching(/drawer-[0-9]+[.]jsonl$/)]
    ])
  })
  expect(await Bun.file(join(home, unknownReadsFile)).exists()).toBe(false)
}, saved))
}
