import { expect, mock, test } from "bun:test"
import type { AsyncContext, Context } from "gpui-kit"
import { ByteSize, Deferred, Effect, FileSystem, Layer, Option, PlatformError } from "effect"
import { TestClock } from "effect/testing"
import { ChatSession } from "../../../packages/herdr-app/src/chat-session"
import { chatTerminal } from "../../../packages/herdr-app/src/chat-terminal"
import { whileDrawerOpen } from "../../../packages/run/src/features/chat/chat-lifetime"

const absent = Option.none()
const fileInfo: FileSystem.File.Info = {
  type: "File", mtime: absent, atime: absent, birthtime: absent, dev: 1n, ino: absent,
  mode: 0o600, nlink: absent, uid: absent, gid: absent, rdev: absent, size: ByteSize.bytes(0), blksize: absent, blocks: absent
}
const ok = { code: 0, stdout: "", stderr: "" }
const appPid = 4242
const home = "/home/example"
const folder = home + "/.orc/chat"

interface Stored {
  readonly info: FileSystem.File.Info
  readonly text: string
}

const notFound = (method: string) => Effect.fail(PlatformError.systemError({ _tag: "NotFound", module: "FileSystem", method }))

const notFoundTerminal = { code: 1, stdout: "", stderr: '{"error":{"kind":"not_found"}}' }

const fakeHerdr = (saved: ReadonlyArray<string> = [], earlierLive: ReadonlyArray<string> = []) => {
  const files = new Map<string, Stored>()
  const store = (path: string, text: string) => {
    files.set(path, { info: fileInfo, text })
  }
  const live = new Set(earlierLive)
  const finished = new Set<string>()
  const leases = new Map<string, string>()
  let leasesHonored = true
  const finish = (address: string) => {
    live.delete(address)
    finished.add(address)
  }
  const kills: Array<string> = []
  for (const name of saved) store(folder + "/" + name, "")
  const launches: Array<ReadonlyArray<string>> = []
  const removals: Array<Promise<typeof ok>> = []
  let appRunning = true
  return {
    files,
    finish,
    finished,
    launches,
    kills,
    removals,
    quitApp: () => { appRunning = false },
    ignoreLeases: () => { leasesHonored = false },
    ownerRunning: (pid: number) => Effect.sync(() => appRunning && pid === appPid),
    write: (path: string, text: string) => Promise.resolve(store(path, text)),
    exec: (program: string, args: ReadonlyArray<string>) => {
      if (program === "ls") {
        const names = [...files.keys()].filter((path) => path.startsWith(folder + "/")).map((path) => path.slice(folder.length + 1))
        return Promise.resolve({ ...ok, stdout: names.join("\n") + "\n" })
      }
      if (program === "sh") return Promise.resolve({ ...ok, stdout: String(appPid) + "\n" })
      if (program === "rm") {
        const completed = Promise.resolve().then(() => {
          const lease = args[1] ?? ""
          files.delete(lease)
          const address = leases.get(lease)
          if (address !== undefined && leasesHonored) finish(address)
          return ok
        })
        removals.push(completed)
        return completed
      }
      if (program !== "mkdir") throw new Error("Unexpected command " + program)
      return Promise.resolve(ok)
    },
    hc: (args: ReadonlyArray<string>) => {
      const [command, terminal = ""] = args
      if (command === "get") {
        const state = live.has(terminal) ? "live" : finished.has(terminal) ? "finished" : null
        return Promise.resolve(state === null ? notFoundTerminal : { ...ok, stdout: JSON.stringify({ state }) })
      }
      if (command === "rm") {
        if (!finished.delete(terminal)) throw new Error("Cannot remove a terminal before exit: " + terminal)
        return Promise.resolve(ok)
      }
      if (command === "kill") {
        kills.push(terminal)
        finish(terminal)
        return Promise.resolve(ok)
      }
      if (command !== "run") throw new Error("Unexpected hc command " + command)
      launches.push(args)
      const address = "terminal-" + String(launches.length)
      const binding = args.find((arg) => arg.startsWith("ORC_CHAT_DRAWER_LEASE="))
      if (binding !== undefined) leases.set(binding.slice("ORC_CHAT_DRAWER_LEASE=".length), address)
      live.add(address)
      return Promise.resolve({ ...ok, stdout: '{"address":"' + address + '"}' })
    },
    fs: FileSystem.layerNoop({
      stat: (path) => Effect.suspend(() => {
        const file = files.get(path)
        return file === undefined ? notFound("stat") : Effect.succeed(file.info)
      }),
      readFileString: (path) => Effect.suspend(() => {
        const file = files.get(path)
        return file === undefined ? notFound("readFileString") : Effect.succeed(file.text)
      })
    })
  }
}

const chat = (saved: ReadonlyArray<string> = [], sleep: (ms: number) => Promise<void> = unused) => {
  const herdr = fakeHerdr(saved)
  const terminal = chatTerminal({
    exec: (program, args) => herdr.exec(program, args), hc: (args) => herdr.hc(args), sleep, write: herdr.write
  }, home, "orc-chat-pane")
  return { ...herdr, session: new ChatSession(terminal) }
}

const launchOf = (args: ReadonlyArray<string> | undefined) => {
  const all = args ?? []
  const [env, binding = "", orc, subcommand, flag, session = ""] = all.slice(all.indexOf("--") + 1)
  expect([env, orc, subcommand, flag]).toEqual(["env", "orc", "chat", "--session"])
  const key = "ORC_CHAT_DRAWER_LEASE="
  expect(binding.startsWith(key)).toBe(true)
  return { session, lease: binding.slice(key.length), cwd: all[all.indexOf("--cwd") + 1] }
}

type End = "dispose" | "unlink" | "quit app"
type Supervisor = typeof whileDrawerOpen

const afterChatEnds = async (end: End, supervise: Supervisor) => {
  const host = chat()
  await host.session.open()
  const { session, lease } = launchOf(host.launches[0])
  return Effect.runPromise(Effect.gen(function*() {
    let piRunning = false
    const started = yield* Deferred.make<void>()
    const pi = Effect.gen(function*() {
      piRunning = true
      yield* Deferred.succeed(started, undefined)
      return yield* Effect.never
    }).pipe(Effect.ensuring(Effect.sync(() => { piRunning = false })))
    const terminal = yield* supervise(pi, { session, lease }, host.ownerRunning).pipe(Effect.forkScoped)
    yield* Deferred.await(started)
    if (end === "unlink") host.files.delete(session)
    else if (end === "quit app") host.quitApp()
    else yield* Effect.promise(() => host.session.dispose())
    yield* TestClock.adjust("2 seconds")
    return { terminalRunning: terminal.pollUnsafe() === undefined, piRunning }
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(host.fs, TestClock.layer()))))
}

for (const end of ["dispose", "unlink", "quit app"] as const) {
  test(end + " does not leave the chat terminal or Pi running", async () => {
    expect(await afterChatEnds(end, whileDrawerOpen)).toEqual({ terminalRunning: false, piRunning: false })
  })
}

test("disposing a chat removes its finished terminal instead of leaking it", async () => {
  const host = chat()
  await host.session.open()
  expect(host.launches[0]).not.toContain("--rm")
  host.finish("terminal-1")
  await host.session.dispose()
  expect([...host.finished]).toEqual([])
})

test("disposing a chat that ignores its lease kills and removes the terminal", async () => {
  const host = chat([], () => Promise.resolve())
  await host.session.open()
  host.ignoreLeases()
  await host.session.dispose()
  expect(host.kills).toEqual(["terminal-1"])
  expect([...host.finished]).toEqual([])
})

test("waiting only for Pi leaves the chat terminal and Pi running after the session is unlinked", async () => {
  expect(await afterChatEnds("unlink", (pi) => pi)).toEqual({ terminalRunning: true, piRunning: true })
})

test("a Chat pane with no saved session starts an empty one in ~/.orc/chat and runs the chat from home", async () => {
  const host = chat()
  await host.session.open()
  const { session, lease, cwd } = launchOf(host.launches[0])
  expect(cwd).toBe(home)
  expect(session).toMatch(/^\/home\/example\/\.orc\/chat\/drawer-\d+\.jsonl$/)
  expect(host.files.get(session)?.text).toBe("")
  expect(host.files.get(lease)?.text).toBe(String(appPid))
})

test("opening Chat resumes the newest saved session instead of starting an empty one", async () => {
  const host = chat(["drawer-100.jsonl", "drawer-300.jsonl", "drawer-200.jsonl", "drawer-400.jsonl.5.1.open", "notes.txt"])
  await host.session.open()
  expect(launchOf(host.launches[0]).session).toBe(folder + "/drawer-300.jsonl")
  expect([...host.files.keys()].filter((path) => path.endsWith(".jsonl"))).toHaveLength(3)
})

test("resuming an exited chat reuses its transcript but not its lease", async () => {
  const host = chat()
  await host.session.open()
  host.finish("terminal-1")
  await host.session.open()
  const [first, second] = [launchOf(host.launches[0]), launchOf(host.launches[1])]
  expect(second.session).toBe(first.session)
  expect(second.lease).not.toBe(first.lease)
  expect(host.files.has(first.lease)).toBe(false)
})

test("opening an already running chat keeps its process instead of launching a second one", async () => {
  const host = chat()
  const first = await host.session.open()
  const second = await host.session.open()
  expect(first?.address).toBe("terminal-1")
  expect(second).toEqual(first)
  expect(host.launches).toHaveLength(1)
})

const startsPi = async (ended: (host: ReturnType<typeof chat>) => Promise<void> | void) => {
  const host = chat()
  await host.session.open()
  const { session, lease } = launchOf(host.launches[0])
  await ended(host)
  const pi = Effect.die("spawned Pi")
  return Effect.runPromise(whileDrawerOpen(pi, { session, lease }, host.ownerRunning).pipe(Effect.provide(host.fs)))
}

test("a disposed chat does not spawn Pi against a missing lease", async () => {
  expect(await startsPi((host) => host.session.dispose())).toBe(0)
})

test("an open chat does not spawn Pi when its session was deleted before launch", async () => {
  expect(await startsPi((host) => { host.files.delete(launchOf(host.launches[0]).session) })).toBe(0)
})

test("a lease left by a Herdr App that has quit does not spawn Pi", async () => {
  expect(await startsPi((host) => host.quitApp())).toBe(0)
})

let app = fakeHerdr()
let sharedValues = new Map<string, unknown>()
let active = "orc-chat"
let pruned = false
const actions: Array<{ name: string; args: unknown }> = []
const pending: Array<Promise<unknown>> = []
const ticks: Array<(cx: AsyncContext) => void> = []
const element = (): object => new Proxy({}, { get: (_target, _name, self: object) => () => self })

void mock.module("gpui-kit", () => ({ View: Object, div: element, image: element, svg: element }))
void mock.module("gpui-base", () => ({ h_flex: element, v_flex: element, TextView: { html: element }, Link: { new: element }, Button: { new: element }, Input: { new: element }, Textarea: { new: element }, Popup: { new: element }, Avatar: { new: element }, AvatarFallback: { new: element }, AvatarImage: { new: element }, Scrollbar: { vertical: element }, InputState: { new: element }, TextareaState: { new: element }, ScrollHandle: { new: () => ({ scroll_to_item: () => undefined }) } }))
void mock.module("herdr", () => ({
  exec: (program: string, args: ReadonlyArray<string>) => app.exec(program, args),
  hc: (args: ReadonlyArray<string>) => app.hc(args),
  writeTextFile: (path: string, text: string) => app.write(path, text).then(() => null),
  home: () => home,
  shared: (key: string) => sharedValues.get(key),
  setShared: (key: string, value: unknown) => {
    sharedValues.set(key, value)
    return null
  },
  props: () => undefined,
  layout: () => ({ id: "orc-views", active, children: [{ id: "orc-chat", type: "stack", children: [
    { id: "orc-chat-raw", type: "column", children: pruned ? [] : [{ id: "orc-chat-pane", type: "block", hidden: true, content: { terminal: "orc-chat-pane" } }] }
  ] }] }),
  readTextFile: () => Promise.resolve(null),
  run: (name: string, args: unknown) => { actions.push({ name, args }); return null },
  settings: () => ({}),
  theme: () => ({})
}))

const unused = (): never => { throw new Error("Unexpected App context call") }
class IdleEntity {
  set_props = unused
  release = unused
}
const cx: Context = Object.assign(IdleEntity, {
  notify: () => undefined,
  spawn: (body: (task: AsyncContext) => unknown) => {
    pending.push(Promise.resolve(body(cx)))
    return { cancel: () => undefined, is_done: () => false }
  },
  focus_handle: () => ({ focus: () => undefined, is_focused: () => false, release: () => true }),
  stop_propagation: unused, bind_keys: unused, propagate: unused, phase: unused, theme: unused, open_url: unused,
  read_from_clipboard: unused, write_to_clipboard: unused, sleep: unused,
  timer: {
    after: (_ms, tick) => { tick(cx); return { cancel: () => undefined, is_done: () => true } },
    every: (_ms, tick) => { ticks.push(tick); return { cancel: () => undefined, is_done: () => false } }
  } satisfies Context["timer"]
}) satisfies Context

const mountChat = async (earlierLive: ReadonlyArray<string> = [], shared: ReadonlyMap<string, unknown> = new Map(), selected = "orc-chat") => {
  app = fakeHerdr([], earlierLive)
  sharedValues = new Map(shared)
  actions.length = 0
  pending.length = 0
  ticks.length = 0
  active = selected
  const { default: OrcChat } = await import("../../../packages/herdr-app/mods/orc-chat/main")
  const view = new OrcChat()
  view.init(undefined, cx)
  await Promise.all(pending)
  return view
}

const tickChat = async () => {
  for (const tick of ticks) tick(cx)
  await Promise.all(pending)
}

const openChat = async (earlierLive: ReadonlyArray<string> = [], shared: ReadonlyMap<string, unknown> = new Map()) => {
  const view = await mountChat(earlierLive, shared)
  await tickChat()
  return view
}

test("mounting Backlog does not start Chat before Orc selects the Chat pane", async () => {
  const view = await mountChat([], new Map(), "orc-board")
  await tickChat()
  expect(app.launches).toHaveLength(0)
  expect(actions).toEqual([])
  active = "orc-chat"
  await tickChat()
  expect(app.launches).toHaveLength(1)
  await view.close(cx)
})

test("opening Chat attaches its terminal to the page instead of an overlay", async () => {
  await openChat()
  const launch = app.launches[0] ?? []
  expect(launch[launch.indexOf("--name") + 1]).toBe("orc-chat-pane")
  expect(actions).toEqual([{ name: "layout.show", args: { id: "orc-chat-pane" } }])
})

test("a restored Raw page with no terminal block attaches the new chat instead of showing a missing node", async () => {
  pruned = true
  try {
    const view = await openChat()
    expect(actions).toContainEqual({
      name: "layout.set",
      args: { layout: expect.objectContaining({ children: [expect.objectContaining({
        id: "orc-chat", children: [expect.objectContaining({
          id: "orc-chat-raw", children: [expect.objectContaining({ type: "block", content: { terminal: expect.any(String) } })]
        })]
      })] }) }
    })
    expect(actions).not.toContainEqual({ name: "layout.show", args: { id: "orc-chat-pane" } })
    await view.close(cx)
  } finally {
    pruned = false
  }
})

test("switching to Backlog and back does not stop or relaunch the running chat", async () => {
  const view = await openChat()
  const { session, lease } = launchOf(app.launches[0])
  for (const tab of ["orc-board", "orc-chat"]) {
    active = tab
    view.render()
    for (const tick of ticks) tick(cx)
    await Promise.all(pending)
  }
  expect(app.launches).toHaveLength(1)
  expect(app.kills).toEqual([])
  expect(app.files.has(lease)).toBe(true)
  await view.close(cx)
  expect([...app.files.keys()]).toEqual([session])
})

test("opening Chat ends the live orc-chat terminal an earlier release left instead of running both", async () => {
  await openChat(["orc-chat"])
  expect(app.kills).toEqual(["orc-chat"])
  expect(app.launches).toHaveLength(1)
})

test("opening Chat clears the earlier release's chat at its saved address instead of leaving it live", async () => {
  await openChat(["t9"], new Map([["orc-drawer.chat", { address: "t9", session: folder + "/drawer-1.jsonl" }]]))
  expect(app.kills).toEqual(["t9"])
  expect(sharedValues.get("orc-drawer.chat")).toBeNull()
})
