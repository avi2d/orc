import { describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect, Layer } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { runChat } from "../../packages/run/src/features/chat/chat"

const probeVar = "ORC_TEST_PROBE"

const packageProvider = {
  id: "claude-bridge",
  credential: "package",
  packages: ["npm:pi-claude-bridge"],
  env: { CLAUDE_CONFIG_DIR: "/accounts/second" }
}

const loginProvider = { id: "opencode-go", credential: "pi-login", nono: { upstream: "https://example.com/v1" } }

// The fake Pi writes the CLAUDE_CONFIG_DIR it really inherits, because the merge with the shell happens in the spawner.
const piSeesAccount = async (providers: ReadonlyArray<object>, orchestrator: string, shellAccount: string): Promise<string> => {
  const home = await mkdtemp(join(tmpdir(), "orc-chat-"))
  const probe = join(home, "probe.txt")
  const shell = process.env.CLAUDE_CONFIG_DIR
  try {
    await writeFile(join(home, "config.json"), JSON.stringify({ providers, models: { orchestrator } }))
    process.env.CLAUDE_CONFIG_DIR = shellAccount
    const spawner = Layer.effect(ChildProcessSpawner.ChildProcessSpawner, Effect.gen(function*() {
      const real = yield* ChildProcessSpawner.ChildProcessSpawner
      return ChildProcessSpawner.make((command) =>
        ChildProcess.isStandardCommand(command) && command.command === "pi"
          ? real.spawn(ChildProcess.make("sh", ["-c", 'printf %s "$CLAUDE_CONFIG_DIR" > "$' + probeVar + '"'], {
            ...command.options,
            env: { ...command.options.env, [probeVar]: probe }
          }))
          : real.spawn(command)
      )
    })).pipe(Layer.provide(BunServices.layer))
    const exit = await Effect.runPromise(runChat(home, ["orc"], null).pipe(Effect.provide(Layer.merge(BunServices.layer, spawner))))
    expect(exit).toBe(0)
    return await readFile(probe, "utf8")
  } finally {
    if (shell === undefined) {
      delete process.env.CLAUDE_CONFIG_DIR
    } else {
      process.env.CLAUDE_CONFIG_DIR = shell
    }
    await rm(home, { recursive: true, force: true })
  }
}

const piArgsFor = async (sessionFile: string | null): Promise<ReadonlyArray<string>> => {
  const home = await mkdtemp(join(tmpdir(), "orc-chat-"))
  const seen: Array<ReadonlyArray<string>> = []
  try {
    await writeFile(join(home, "config.json"), JSON.stringify({ providers: [loginProvider], models: { orchestrator: "opencode-go/model" } }))
    const spawner = Layer.effect(ChildProcessSpawner.ChildProcessSpawner, Effect.gen(function*() {
      const real = yield* ChildProcessSpawner.ChildProcessSpawner
      return ChildProcessSpawner.make((command) => {
        if (ChildProcess.isStandardCommand(command) && command.command === "pi") {
          seen.push(command.args.map(String))
          return real.spawn(ChildProcess.make("true", [], command.options))
        }
        return real.spawn(command)
      })
    })).pipe(Layer.provide(BunServices.layer))
    await Effect.runPromise(runChat(home, ["orc"], sessionFile).pipe(Effect.provide(Layer.merge(BunServices.layer, spawner))))
    expect(seen).toHaveLength(1)
    return seen[0] ?? []
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}

const sessionArgsOf = (args: ReadonlyArray<string>): ReadonlyArray<string> =>
  args.flatMap((arg, index) => args[index - 1] === "--session" ? ["--session", arg] : [])

describe("runChat", () => {
  test("source chat gives Pi an extension Node can load instead of Bun-only Markdown imports", async () => {
    const home = await mkdtemp(join(tmpdir(), "orc-chat-node-"))
    try {
      await writeFile(join(home, "config.json"), JSON.stringify({ providers: [loginProvider], models: { orchestrator: "opencode-go/model" } }))
      const spawner = Layer.effect(ChildProcessSpawner.ChildProcessSpawner, Effect.gen(function*() {
        const real = yield* ChildProcessSpawner.ChildProcessSpawner
        return ChildProcessSpawner.make((command) => {
          if (ChildProcess.isStandardCommand(command) && command.command === "pi") {
            const index = command.args.indexOf("--extension")
            const extension = command.args[index + 1]
            if (typeof extension !== "string") throw new Error("Pi did not receive an extension")
            return real.spawn(ChildProcess.make("node", ["--input-type=module", "-e", "await import(process.argv[1])", extension], command.options))
          }
          return real.spawn(command)
        })
      })).pipe(Layer.provide(BunServices.layer))
      const exit = await Effect.runPromise(runChat(home, ["orc"], null).pipe(Effect.provide(Layer.merge(BunServices.layer, spawner))))
      expect(exit).toBe(0)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  }, 60_000)

  test("a relative --session file reaches Pi as an absolute path, not as a session id Pi would search for", async () => {
    expect(sessionArgsOf(await piArgsFor("chats/orc.jsonl"))).toEqual(["--session", join(process.cwd(), "chats/orc.jsonl")])
  })

  test("a chat with no --session passes Pi no --session instead of an empty one", async () => {
    expect(sessionArgsOf(await piArgsFor(null))).toEqual([])
  })

  test("a CLAUDE_CONFIG_DIR the shell exports does not override the orchestrator provider's env", async () => {
    expect(await piSeesAccount([packageProvider], "claude-bridge/claude-sonnet-5-5", "/accounts/main")).toBe("/accounts/second")
  })

  test("a provider with no env leaves the account the shell exports in place", async () => {
    expect(await piSeesAccount([loginProvider], "opencode-go/model", "/accounts/main")).toBe("/accounts/main")
  })

  test("an orchestrator model whose provider is not in config.json leaves the shell's account in place", async () => {
    expect(await piSeesAccount([packageProvider], "other/model", "/accounts/main")).toBe("/accounts/main")
  })
})
