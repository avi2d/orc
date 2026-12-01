import { expect, test } from "bun:test"
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises"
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

test("settings follows the effective home and distinguishes missing, invalid and blocked files", () =>
  withHome(async (root, home) => {
    const config = join(home, "config.json")
    const dispatch = join(home, "backlog", "dispatch.json")
    const projects = join(home, "backlog", "projects.json")
    const waits = join(home, "backlog", "waits.json")
    await symlink(join(root, "config-target"), config)
    await writeFile(join(root, "config-target"), JSON.stringify({ providers: [] }))
    await writeFile(projects, '{"projects":[]}')
    await writeFile(waits, JSON.stringify({ at: sentinel, waits: false }))

    expect(runSettings(root, "custom", ["--json"])).toMatchObject({
      schema: "orc.app.settings.v1",
      home,
      config: { status: "read", path: config, value: { providers: [] } },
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
      reviewers: {
        "demo/write": { otherFamily: ["alt/review"], sameFamily: ["demo/review", "author"] },
        default: { otherFamily: ["demo/review"], sameFamily: ["author"] }
      },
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
            { writer: { kind: "default" }, otherFamily: [{ kind: "model", value: "demo/review" }], sameFamily: [{ kind: "author" }] },
            {
              writer: { kind: "model", value: "demo/write" },
              otherFamily: [{ kind: "model", value: "alt/review" }],
              sameFamily: [{ kind: "model", value: "demo/review" }, { kind: "author" }]
            }
          ],
          models: { planner: { kind: "hidden" } },
          review: { maxFixRounds: { value: 2, source: "default" } },
          heavy: { limit: { value: "auto", source: "default" }, customCommandCount: { value: 0, source: "default" }, forwarded: true },
          customUpdateCommand: true
        }
      },
      dispatch: {
        status: "read",
        value: {
          machines: [{ name: "demo-node", slots: 0, pinnedOnly: { value: false, source: "default" }, start: "custom" }],
          quota: { floorPercent: { value: 0, source: "default" }, accounts: [{ name: "sample", kind: "token-file", provider: "demo" }] }
        }
      },
      projects: { status: "read", value: [{ name: "garden", checkoutMachines: ["demo-node"], mode: { value: "orc", source: "default" }, automaticMerge: { value: false, source: "default" }, upstreamCount: { value: 0, source: "default" } }] },
      waits: { status: "read", value: { at: snapshotTime, waits: [{ task: "garden-1", category: "quota" }, { task: "garden-2", category: "other" }] } }
    })
    expect(runSettings(root, home, ["validate", "backlog/dispatch.json"], dispatch)).toEqual(validation("backlog/dispatch.json", "valid"))
    expect(await Bun.file(marker).exists()).toBe(false)
  }))

const gardenTaskFile = (claim: ReadonlyArray<string> = []): string => [
  "---",
  'id: "garden-1"',
  'title: "Update the garden"',
  'project: "garden"',
  "machine: null",
  "depends_on: []",
  `created: "${snapshotTime}"`,
  ...claim,
  "---",
  "# Update the garden",
  ""
].join("\n")

const writeRankedBacklog = async (home: string): Promise<string> => {
  const backlog = join(home, "backlog")
  const start = ["orc", "runner", "start"]
  await writeFile(join(backlog, "dispatch.json"), JSON.stringify({
    machines: [
      { name: "spare-box", slots: 6, start },
      { name: "second-box", priority: 2, slots: 2, pinnedOnly: true, start },
      { name: "first-box", priority: 1, slots: 9, loadLimit: 4, start }
    ],
    quota: { provider: "demo", command: ["unused"], accounts: [{ name: "sample", kind: "none" }] }
  }))
  const taken = join(backlog, "taken")
  await mkdir(taken)
  await writeFile(join(taken, "garden-1.md"), gardenTaskFile([
    'beat: "beat-sample"',
    'taken_for: "first-box"',
    'account: "sample"',
    `taken_at: "${snapshotTime}"`
  ]))
  return taken
}

test("settings skips a FIFO without losing the priority order or counting an idle machine as busy", () =>
  withHome(async (root, home) => {
    const taken = await writeRankedBacklog(home)
    expect(Bun.spawnSync(["mkfifo", join(taken, "garden-2.md")]).exitCode).toBe(0)

    expect(runSettings(root, home, ["--json"])).toMatchObject({
      dispatch: {
        status: "read",
        value: {
          machines: [
            { name: "first-box", priority: 1, slots: 9, busy: 1, loadLimit: 4, pinnedOnly: { value: false, source: "default" } },
            { name: "second-box", priority: 2, slots: 2, busy: 0, loadLimit: null, pinnedOnly: { value: true, source: "file" } },
            { name: "spare-box", priority: null, slots: 6, busy: 0, loadLimit: null, pinnedOnly: { value: false, source: "default" } }
          ]
        }
      }
    })
  }))

test("settings counts a recoverable grab without restoring it or counting it after requeue", () =>
  withHome(async (root, home) => {
    const taken = await writeRankedBacklog(home)
    const grab = ".garden-1.grab-2147483647-" + crypto.randomUUID() + ".tmp"
    await rename(join(taken, "garden-1.md"), join(taken, grab))
    const original = await readFile(join(taken, grab), "utf8")
    const expectBusy = (busy: number) => {
      expect(runSettings(root, home, ["--json"])).toMatchObject({
        dispatch: { status: "read", value: { machines: [{ name: "first-box", busy }, { busy: 0 }, { busy: 0 }] } }
      })
    }

    expectBusy(1)
    expect(await readdir(taken)).toEqual([grab])
    const queued = join(home, "backlog", "new")
    await mkdir(queued)
    await writeFile(join(queued, "garden-1.md"), gardenTaskFile())
    expectBusy(0)
    expect(await readdir(taken)).toEqual([grab])
    expect(await readFile(join(taken, grab), "utf8")).toBe(original)
  }))

test("settings does not let a retried task's old closed grab hide its current claim", () =>
  withHome(async (root, home) => {
    await writeRankedBacklog(home)
    const closed = join(home, "backlog", "closed")
    await mkdir(closed)
    const grab = ".garden-1.grab-2147483647-" + crypto.randomUUID() + ".tmp"
    await writeFile(join(closed, grab), gardenTaskFile([
      'beat: "beat-previous"',
      'taken_for: "first-box"',
      'account: "sample"',
      'taken_at: "2025-12-31T23:50:00Z"',
      "outcome: start-failed",
      'closed_at: "2025-12-31T23:55:00Z"'
    ]))

    expect(runSettings(root, home, ["--json"])).toMatchObject({
      dispatch: { status: "read", value: { machines: [{ name: "first-box", busy: 1 }, { busy: 0 }, { busy: 0 }] } }
    })
    expect(await readdir(closed)).toEqual([grab])
  }))

test("settings validation rejects bad reviewer and checkout references without saving or echoing errors", () =>
  withHome(async (root, home) => {
    const path = join(home, "config.json")
    const original = '{"providers":[]}'
    await writeFile(path, original)
    const candidate = {
      providers: [{ id: "demo", credential: "pi-login" }],
      reviewers: { default: { otherFamily: ["Alt/" + sentinel], sameFamily: ["author"] } }
    }
    expect(runSettings(root, home, ["validate", "config.json"], candidate)).toEqual(validation("config.json", "invalid"))
    expect(runSettings(root, home, ["validate", "config.json"], { providers: [], [sentinel]: true })).toEqual(validation("config.json", "invalid"))
    expect(runSettings(root, home, ["validate", "config.json"], { ...candidate, reviewers: { default: { otherFamily: ["demo/review"], sameFamily: ["author"] } } })).toEqual(validation("config.json", "valid"))
    expect(await readFile(path, "utf8")).toBe(original)

    const projects = { projects: [{ name: "garden", checkouts: { sample: "/example/garden" } }] }
    const dispatch = {
      machines: [{ name: "sample", slots: 1, start: ["orc", "runner", "start"] }],
      quota: { provider: "demo", command: ["unused"], accounts: [{ name: "sample", kind: "none" }] }
    }
    await writeFile(join(home, "backlog", "projects.json"), JSON.stringify(projects))
    await writeFile(join(home, "backlog", "dispatch.json"), JSON.stringify(dispatch))
    expect(runSettings(root, home, ["validate", "backlog/dispatch.json"], { ...dispatch, machines: [] })).toEqual({
      ...validation("backlog/dispatch.json", "invalid"), breaks: "backlog/projects.json"
    })
    expect(runSettings(root, home, ["validate", "backlog/dispatch.json"], {
      ...dispatch, machines: [{ ...dispatch.machines[0], name: "renamed" }]
    })).toEqual({ ...validation("backlog/dispatch.json", "invalid"), breaks: "backlog/projects.json" })
    expect(runSettings(root, home, ["validate", "backlog/dispatch.json"], dispatch)).toEqual(validation("backlog/dispatch.json", "valid"))
    expect(runSettings(root, home, ["validate", "backlog/projects.json"], {
      projects: [{ name: "garden", checkouts: { unknown: "/example/garden" } }]
    })).toEqual(validation("backlog/projects.json", "invalid"))
    expect(await readFile(join(home, "backlog", "dispatch.json"), "utf8")).toBe(JSON.stringify(dispatch))
    expect(await readFile(join(home, "backlog", "projects.json"), "utf8")).toBe(JSON.stringify(projects))
    await writeFile(join(home, "backlog", "projects.json"), '{"projects":false}')
    expect(runSettings(root, home, ["validate", "backlog/dispatch.json"], dispatch)).toEqual({
      ...validation("backlog/dispatch.json", "blocked"), dependency: "backlog/projects.json", reason: "invalid"
    })
  }))

test("settings follows regular-file symlinks for every file and validation dependency", () =>
  withHome(async (root, home) => {
    const files = [
      { name: "config.json", value: { providers: [] } },
      {
        name: "backlog/dispatch.json",
        value: {
          machines: [{ name: "sample", slots: 1, start: ["orc", "runner", "start"] }],
          quota: { provider: "demo", command: ["unused"], accounts: [{ name: "sample", kind: "none" }] }
        }
      },
      { name: "backlog/projects.json", value: { projects: [{ name: "garden", checkouts: { sample: "/example/garden" } }] } },
      { name: "backlog/waits.json", value: { at: snapshotTime, waits: [] } }
    ]
    for (const [index, file] of files.entries()) {
      const target = join(root, "target-" + index)
      await writeFile(target, JSON.stringify(file.value))
      await symlink(target, join(home, file.name))
    }
    expect(runSettings(root, home, ["--json"])).toMatchObject({
      config: { status: "read" },
      dispatch: { status: "read" },
      projects: { status: "read" },
      waits: { status: "read" }
    })
    for (const file of files.slice(0, 3)) {
      expect(runSettings(root, home, ["validate", file.name], file.value)).toEqual(validation(file.name, "valid"))
    }
  }))

test("settings refuses FIFOs and directories instead of blocking on special-file reads", () =>
  withHome(async (root, home) => {
    const fifo = join(home, "config.json")
    expect(Bun.spawnSync(["mkfifo", fifo]).exitCode).toBe(0)
    await symlink(fifo, join(home, "backlog", "waits.json"))
    await mkdir(join(home, "backlog", "dispatch.json"))
    await writeFile(join(home, "backlog", "projects.json"), '{"projects":[]}')
    expect(runSettings(root, home, ["--json"])).toMatchObject({
      config: { status: "unreadable" },
      dispatch: { status: "unreadable" },
      projects: { status: "blocked", dependency: "backlog/dispatch.json" },
      waits: { status: "unreadable" }
    })
    expect(runSettings(root, home, ["validate", "backlog/projects.json"], { projects: [] })).toEqual({
      ...validation("backlog/projects.json", "blocked"), dependency: "backlog/dispatch.json", reason: "unreadable"
    })
  }))

test("settings distinguishes explicitly saved defaults from omitted defaults", () =>
  withHome(async (root, home) => {
    await writeFile(join(home, "config.json"), JSON.stringify({
      providers: [], review: { maxFixRounds: 2 }, heavy: { limit: "auto", commands: [] }
    }))
    await writeFile(join(home, "backlog", "dispatch.json"), JSON.stringify({
      machines: [{ name: "sample", slots: 1, pinnedOnly: false, start: ["orc", "runner", "start"] }],
      quota: { provider: "demo", command: ["unused"], floorPercent: 0, accounts: [{ name: "sample", kind: "none" }] }
    }))
    await writeFile(join(home, "backlog", "projects.json"), JSON.stringify({
      projects: [{ name: "garden", checkouts: { sample: "/example/garden" }, mode: "orc", yolo: false, upstream: [] }]
    }))
    expect(runSettings(root, home, ["--json"])).toMatchObject({
      config: {
        status: "read",
        value: {
          review: { maxFixRounds: { value: 2, source: "file" } },
          heavy: { limit: { value: "auto", source: "file" }, customCommandCount: { value: 0, source: "file" } }
        }
      },
      dispatch: {
        status: "read",
        value: {
          machines: [{ pinnedOnly: { value: false, source: "file" } }],
          quota: { floorPercent: { value: 0, source: "file" } }
        }
      },
      projects: {
        status: "read",
        value: [{
          mode: { value: "orc", source: "file" },
          automaticMerge: { value: false, source: "file" },
          upstreamCount: { value: 0, source: "file" }
        }]
      }
    })
    await writeFile(join(home, "config.json"), '{"providers":[],"review":{},"heavy":{}}')
    expect(runSettings(root, home, ["--json"])).toMatchObject({
      config: {
        status: "read",
        value: {
          review: { maxFixRounds: { value: 2, source: "default" } },
          heavy: { limit: { value: "auto", source: "default" }, customCommandCount: { value: 0, source: "default" } }
        }
      }
    })
  }))

test("settings leaves resume, reviewer, hold and unknown waits neutral instead of claiming placement", () =>
  withHome(async (root, home) => {
    await writeFile(join(home, "backlog", "waits.json"), JSON.stringify({
      at: snapshotTime,
      waits: [
        { task: "garden-1", reason: "the reviewer provider is not configured" },
        { task: "garden-2", reason: "parked run example is unavailable on sample: " + sentinel },
        { task: "garden-3", reason: "parked run example is still running on sample" },
        { task: "garden-4", reason: "held for the owner: " + sentinel },
        { task: "garden-5", reason: "parked on example for the owner's answer to Q1" },
        { task: "garden-6", reason: sentinel },
        { task: "garden-7", reason: "no account has room for the dispatch route" },
        { task: "garden-8", reason: "the token for sample is unread: " + sentinel }
      ]
    }))
    expect(runSettings(root, home, ["--json"])).toMatchObject({
      waits: {
        status: "read",
        value: {
          at: snapshotTime,
          waits: [
            { task: "garden-1", category: "other" },
            { task: "garden-2", category: "other" },
            { task: "garden-3", category: "other" },
            { task: "garden-4", category: "other" },
            { task: "garden-5", category: "other" },
            { task: "garden-6", category: "other" },
            { task: "garden-7", category: "quota" },
            { task: "garden-8", category: "credential" }
          ]
        }
      }
    })
  }))
