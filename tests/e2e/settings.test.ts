import { expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { binPath } from "./dispatch-helpers"

const sentinel = "settings-secret-fixture"
const snapshotTime = "2026-01-01T00:00:00Z"

const withHome = async (use: (root: string, home: string) => Promise<void>) => {
  const root = await mkdtemp(join(tmpdir(), "orc-settings-e2e-"))
  try {
    const home = join(root, "custom")
    await mkdir(join(home, "backlog"), { recursive: true })
    await use(root, home)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

const runSettings = (root: string, orcHome: string, args: ReadonlyArray<string>, input?: unknown): unknown => {
  const run = Bun.spawnSync([process.execPath, binPath, "app", "settings", ...args], {
    cwd: root,
    env: { HOME: root, ORC_HOME: orcHome, PATH: process.env.PATH },
    stdin: input === undefined ? "ignore" : new TextEncoder().encode(JSON.stringify(input)),
    timeout: 10_000
  })
  const stdout = run.stdout.toString()
  const stderr = run.stderr.toString()
  expect(stdout.includes(sentinel) || stderr.includes(sentinel)).toBe(false)
  expect(stderr).toBe("")
  expect(run.exitCode).toBe(0)
  return JSON.parse(stdout)
}

const validation = (file: string, status: string) => ({ schema: "orc.app.settings.validation.v1", file, status })

test("settings reads the effective home without collapsing missing, unreadable, invalid and blocked files", () =>
  withHome(async (root, home) => {
    const config = join(home, "config.json")
    const dispatch = join(home, "backlog", "dispatch.json")
    const projects = join(home, "backlog", "projects.json")
    const waits = join(home, "backlog", "waits.json")
    await symlink(join(root, "credential-file"), config)
    await writeFile(join(root, "credential-file"), JSON.stringify({ providers: [] }))
    await writeFile(projects, '{"projects":[]}')
    await writeFile(waits, JSON.stringify({ at: sentinel, waits: false }))

    expect(runSettings(root, "custom", ["--json"])).toMatchObject({
      schema: "orc.app.settings.v1",
      home,
      config: { status: "unreadable", path: config },
      dispatch: { status: "missing", path: dispatch },
      projects: { status: "blocked", path: projects, dependency: "backlog/dispatch.json" },
      waits: { status: "invalid", path: waits }
    })
    expect(runSettings(root, "", ["--json"])).toMatchObject({ home: join(root, ".orc"), config: { status: "missing" } })
  }))

test("settings projects defaults and reviewer order without returning secrets or executing configured commands", () =>
  withHome(async (root, home) => {
    const marker = join(root, "configured-command-ran")
    const command = ["/bin/sh", "-c", 'touch "$1"', sentinel, marker]
    const config = {
      providers: [
        { id: "demo", credential: "pi-login", nono: { upstream: "https://demo.invalid/" + sentinel, credentialFormat: sentinel + " {}" } },
        { id: "alt", credential: "package", packages: ["https://demo.invalid/" + sentinel], env: { PROVIDER_KEY: sentinel } },
        { id: "file", credential: "token-file", tokenFile: { path: join(root, sentinel) } }
      ],
      reviewers: [{ provider: "alt", model: "alt/review" }, { provider: "demo", model: "demo/review" }],
      models: { planner: "demo/https://example.invalid?key=" + sentinel },
      heavy: { through: command },
      update: { command }
    }
    const dispatch = {
      machines: [{ name: "demo-node", slots: 0, start: command }],
      quota: { provider: "demo", command, accounts: [{ name: "sample", tokenFile: join(root, sentinel) }] }
    }
    await writeFile(join(home, "config.json"), JSON.stringify(config))
    await writeFile(join(home, "backlog", "dispatch.json"), JSON.stringify(dispatch))
    await writeFile(join(home, "backlog", "projects.json"), JSON.stringify({
      projects: [{ name: "garden", checkouts: { "demo-node": join(root, sentinel) } }]
    }))
    await writeFile(join(home, "backlog", "waits.json"), JSON.stringify({
      at: snapshotTime, waits: [{ task: "garden-1", reason: "no account has room" }, { task: "garden-2", reason: sentinel }]
    }))

    expect(runSettings(root, home, ["--json"])).toMatchObject({
      config: {
        status: "read",
        value: {
          providers: [
            { id: "demo", credential: "pi-login", proxy: { customHeader: false, customFormat: true } },
            { id: "alt", credential: "package", packageCount: 1, environmentOverrides: true },
            { id: "file", credential: "token-file", reference: "file" }
          ],
          reviewers: [
            { provider: "alt", model: { kind: "model", value: "alt/review" } },
            { provider: "demo", model: { kind: "model", value: "demo/review" } }
          ],
          models: { planner: { kind: "hidden" } },
          review: { maxFixRounds: 2 },
          heavy: { limit: "auto", forwarded: true },
          customUpdateCommand: true
        }
      },
      dispatch: {
        status: "read",
        value: {
          machines: [{ name: "demo-node", slots: 0, pinnedOnly: false, start: "custom" }],
          quota: { floorPercent: 0, accounts: [{ name: "sample", kind: "token-file", provider: "demo" }] }
        }
      },
      projects: { status: "read", value: [{ name: "garden", checkoutMachines: ["demo-node"], mode: "orc", automaticMerge: false }] },
      waits: { status: "read", value: { at: snapshotTime, waits: [{ task: "garden-1", category: "quota" }, { task: "garden-2", category: "placement" }] } }
    })
    expect(runSettings(root, home, ["validate", "backlog/dispatch.json"], dispatch)).toEqual(validation("backlog/dispatch.json", "valid"))
    expect(await Bun.file(marker).exists()).toBe(false)
  }))

test("settings validation rejects bad reviewer and checkout references without saving or echoing errors", () =>
  withHome(async (root, home) => {
    const path = join(home, "config.json")
    const original = '{"providers":[]}'
    await writeFile(path, original)
    const candidate = {
      providers: [{ id: "demo", credential: "pi-login" }],
      reviewers: [{ provider: "demo", model: "alt/" + sentinel }]
    }
    expect(runSettings(root, home, ["validate", "config.json"], candidate)).toEqual(validation("config.json", "invalid"))
    expect(runSettings(root, home, ["validate", "config.json"], { providers: [], [sentinel]: true })).toEqual(validation("config.json", "invalid"))
    expect(runSettings(root, home, ["validate", "config.json"], { ...candidate, reviewers: [{ provider: "demo", model: "demo/review" }] })).toEqual(validation("config.json", "valid"))
    expect(await readFile(path, "utf8")).toBe(original)

    const projects = { projects: [{ name: "garden", checkouts: { sample: "/example/garden" } }] }
    const dispatch = {
      machines: [{ name: "sample", slots: 1, start: ["orc", "runner", "start"] }],
      quota: { provider: "demo", command: ["unused"], accounts: [{ name: "sample", kind: "none" }] }
    }
    await writeFile(join(home, "backlog", "projects.json"), JSON.stringify(projects))
    await writeFile(join(home, "backlog", "dispatch.json"), JSON.stringify(dispatch))
    expect(runSettings(root, home, ["validate", "backlog/dispatch.json"], { ...dispatch, machines: [] })).toEqual({
      ...validation("backlog/dispatch.json", "blocked"), dependency: "backlog/projects.json", reason: "invalid"
    })
    expect(runSettings(root, home, ["validate", "backlog/projects.json"], {
      projects: [{ name: "garden", checkouts: { unknown: "/example/garden" } }]
    })).toEqual(validation("backlog/projects.json", "invalid"))
  }))
