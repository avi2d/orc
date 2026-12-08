import { expect, test } from "bun:test"
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { binPath } from "./dispatch-helpers"

const sentinel = "settings-secret-fixture"
const snapshotTime = "2026-01-01T00:00:00Z"
const accountSelectionExplanation = {
  summary: "The scheduler could not select an account.",
  next: "Check the scheduler log or the task dispatch rules."
}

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
      waits: {
        status: "read",
        value: {
          at: snapshotTime,
          waits: [
            { task: "garden-1", category: "quota", explanation: accountSelectionExplanation },
            { task: "garden-2", category: "other" }
          ]
        }
      }
    })
    expect(runSettings(root, home, ["validate", "backlog/dispatch.json"], dispatch)).toEqual(validation("backlog/dispatch.json", "valid"))
    expect(await Bun.file(marker).exists()).toBe(false)
  }))

test("settings shows configured machine priority and slot limits without live counts", () =>
  withHome(async (root, home) => {
    const start = ["orc", "runner", "start"]
    await writeFile(join(home, "backlog", "dispatch.json"), JSON.stringify({
      machines: [
        { name: "spare-box", slots: 6, start },
        { name: "second-box", priority: 2, slots: 2, pinnedOnly: true, start },
        { name: "first-box", priority: 1, slots: 9, loadLimit: 4, start }
      ],
      quota: { provider: "demo", command: ["unused"], accounts: [{ name: "sample", kind: "none" }] }
    }))

    const settings = runSettings(root, home, ["--json"])
    expect(settings).toMatchObject({
      dispatch: {
        status: "read",
        value: {
          machines: [
            { name: "first-box", priority: 1, slots: 9, loadLimit: 4, pinnedOnly: { value: false, source: "default" } },
            { name: "second-box", priority: 2, slots: 2, loadLimit: null, pinnedOnly: { value: true, source: "file" } },
            { name: "spare-box", priority: null, slots: 6, loadLimit: null, pinnedOnly: { value: false, source: "default" } }
          ]
        }
      }
    })
    for (const index of ["0", "1", "2"]) {
      expect(settings).not.toHaveProperty(["dispatch", "value", "machines", index, "busy"])
    }
  }))

const reviewerConfig = (model: string) => ({
  providers: [{ id: "demo", credential: "pi-login" }],
  reviewers: { default: { otherFamily: [model], sameFamily: ["author"] } }
})

test.each([
  ["rejects an unknown reviewer provider", reviewerConfig("Alt/" + sentinel), "invalid"],
  ["rejects an unknown config field", { providers: [], [sentinel]: true }, "invalid"],
  ["accepts a configured reviewer provider", reviewerConfig("demo/review"), "valid"]
] as const)("settings validation %s without saving or echoing errors", (_behavior, candidate, status) =>
  withHome(async (root, home) => {
    const path = join(home, "config.json")
    const original = '{"providers":[]}'
    await writeFile(path, original)

    expect(runSettings(root, home, ["validate", "config.json"], candidate)).toEqual(validation("config.json", status))
    expect(await readFile(path, "utf8")).toBe(original)
  }))

const dispatchFile = "backlog/dispatch.json"
const projectsFile = "backlog/projects.json"
const checkoutProjects = { projects: [{ name: "garden", checkouts: { sample: "/example/garden" } }] }
const checkoutMachine = { name: "sample", slots: 1, start: ["orc", "runner", "start"] }
const checkoutDispatch = {
  machines: [checkoutMachine],
  quota: { provider: "demo", command: ["unused"], accounts: [{ name: "sample", kind: "none" }] }
}
const breaksProjects = { ...validation(dispatchFile, "invalid"), breaks: projectsFile }

test.each([
  {
    behavior: "rejects removing a machine used by a checkout",
    file: dispatchFile,
    candidate: { ...checkoutDispatch, machines: [] },
    expected: breaksProjects
  },
  {
    behavior: "rejects renaming a machine used by a checkout",
    file: dispatchFile,
    candidate: { ...checkoutDispatch, machines: [{ ...checkoutMachine, name: "renamed" }] },
    expected: breaksProjects
  },
  {
    behavior: "accepts dispatch that preserves the checkout machine",
    file: dispatchFile,
    candidate: checkoutDispatch,
    expected: validation(dispatchFile, "valid")
  },
  {
    behavior: "rejects a checkout on an unknown machine",
    file: projectsFile,
    candidate: { projects: [{ name: "garden", checkouts: { unknown: "/example/garden" } }] },
    expected: validation(projectsFile, "invalid")
  },
  {
    behavior: "blocks dispatch validation when the saved projects file is invalid",
    file: dispatchFile,
    candidate: checkoutDispatch,
    savedProjects: { projects: false },
    expected: { ...validation(dispatchFile, "blocked"), dependency: projectsFile, reason: "invalid" }
  }
])("settings validation $behavior without saving or echoing errors", ({ file, candidate, savedProjects = checkoutProjects, expected }) =>
  withHome(async (root, home) => {
    const dispatchPath = join(home, dispatchFile)
    const projectsPath = join(home, projectsFile)
    const originalDispatch = JSON.stringify(checkoutDispatch)
    const originalProjects = JSON.stringify(savedProjects)
    await writeFile(dispatchPath, originalDispatch)
    await writeFile(projectsPath, originalProjects)

    expect(runSettings(root, home, ["validate", file], candidate)).toEqual(expected)
    expect(await readFile(dispatchPath, "utf8")).toBe(originalDispatch)
    expect(await readFile(projectsPath, "utf8")).toBe(originalProjects)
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

test("settings reports a priority floor with the task title and omits lookalike reasons with secret suffixes", () =>
  withHome(async (root, home) => {
    const queued = join(home, "backlog", "new")
    await mkdir(queued)
    await copyFile(new URL("../fixtures/herdr-board/backlog/new/garden-1.md", import.meta.url), join(queued, "garden-1.md"))
    const reason = "P1 is under the floor P0 of the project garden"
    await writeFile(join(home, "backlog", "waits.json"), JSON.stringify({
      at: snapshotTime,
      waits: [
        { task: "garden-1", reason },
        { task: "garden-2", reason: reason + " " + sentinel },
        { task: "../outside-1", reason }
      ]
    }))
    expect(runSettings(root, home, ["--json"])).toMatchObject({
      waits: {
        status: "read",
        value: {
          at: snapshotTime,
          waits: [
            {
              task: "garden-1", title: "Plant the spring garden",
              explanation: {
                summary: "Priority P1 is below this project’s minimum, P0.",
                next: "Raise the task’s priority to P0 or lower the project’s minimum."
              }
            },
            { task: "garden-2", title: null, explanation: null }
          ]
        }
      }
    })
  }))

test("settings does not claim an account selection failure proves quota was exhausted", () =>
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
            { task: "garden-7", category: "quota", explanation: accountSelectionExplanation },
            { task: "garden-8", category: "credential" }
          ]
        }
      }
    })
  }))
