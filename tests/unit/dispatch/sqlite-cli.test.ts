import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import * as BunServices from "@effect/platform-bun/BunServices"
import { Console, Effect, Schema } from "effect"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { parseDispatchArgs } from "../../../packages/run/src/app/dispatch-args"
import { type DispatchPlace, runDispatch } from "../../../packages/run/src/app/dispatch-cli"
import { sqliteRepository } from "../../../packages/run/src/app/dispatch-sqlite-repository"
import type { DispatchStore } from "../../../packages/run/src/entities/dispatch-store/index"
import { importLegacyBacklog } from "../../../packages/run/src/features/importing-backlog/index"
import { commit, homeFactory, ok, openStore, questionFor, taskFor } from "./store-fixture"

const newHome = homeFactory()
const onHome = async (testHome: (home: string, store: DispatchStore) => Promise<void>) => {
  const home = newHome()
  const store = await openStore(home)
  try {
    await testHome(home, store)
  } finally {
    store.close()
  }
}

const command = async (home: string, group: "backlog" | "attention" | "heavy", argv: ReadonlyArray<string>, stdin: DispatchPlace["stdin"] = Effect.succeed(""), backend: "legacy" | "sqlite" = "sqlite") => {
  const args = parseDispatchArgs(group, argv)
  if (args.kind === "UsageError") throw new Error(args.detail)
  const place: DispatchPlace = { home, cwd: home, env: {}, self: ["orc"], stdin, stdinIsTerminal: false, stdoutIsTerminal: false }
  const lines: string[] = []
  const capture: Console.Console = { ...console, log: (line: unknown) => { lines.push(String(line)) } }
  await Effect.runPromise(runDispatch(args, place, backend).pipe(
    Effect.provide(BunServices.layer), Effect.provideService(Console.Console, capture)
  ))
  return lines.join("\n")
}

const refusal = (run: Promise<string>): Promise<string> =>
  run.then((out) => "no refusal: " + out, (cause: unknown) => String(cause))

test("heavy path is not refused on a switched home or coupled to its task database", async () => {
  const home = newHome()
  writeFileSync(home + "/config.json", JSON.stringify({ providers: [], heavy: { through: [home + "/private-executor"] } }))
  const run = (backend: "legacy" | "sqlite") => command(home, "heavy", ["path"], Effect.succeed(""), backend)
  const legacy = await run("legacy")
  expect(legacy).toBe(home + "/heavy/bin")
  writeFileSync(home + "/dispatch.active", crypto.randomUUID() + "\n")
  expect(await run("legacy")).toBe(legacy)
  expect(await run("sqlite")).toBe(legacy)
  expect(existsSync(home + "/dispatch.sqlite")).toBe(false)
  expect(await refusal(command(home, "backlog", ["--json"], Effect.succeed(""), "legacy"))).toContain("cannot open dispatch.sqlite")
})

test("migration flags are not order-dependent and still reject duplicate or unsupported arguments", () => {
  for (const flags of [[], ["--json"], ["--activate"], ["--activate", "--json"], ["--json", "--activate"]]) {
    expect(parseDispatchArgs("backlog", ["migrate", ...flags])).toEqual({
      kind: "MigrateBacklog", json: flags.includes("--json"), activate: flags.includes("--activate")
    })
  }
  for (const flags of [["--activate", "--activate"], ["--json", "--json"], ["--json", "--activate", "--other"]]) {
    expect(parseDispatchArgs("backlog", ["migrate", ...flags]).kind).toBe("UsageError")
  }
})

test("migration reports a corrupt database instead of an empty error", async () => {
  const home = newHome()
  writeFileSync(home + "/dispatch.sqlite", "not a database")
  const detail = await refusal(command(home, "backlog", ["migrate"], Effect.succeed(""), "legacy"))
  expect(detail).toContain("cannot open dispatch.sqlite:")
  expect(detail).toContain("not a database")
  expect(existsSync(home + "/dispatch.active")).toBe(false)
})

test("repository queries and writes retain the malformed config's file and reason instead of a blank error", async () => {
  const home = newHome()
  const file = home + "/dispatch-github.json"
  const repository = sqliteRepository(home, home, "test-home", "sample-1")
  const view = { state: "OPEN", headRefOid: "a".repeat(40), baseRefName: "main", statusCheckRollup: [] }
  const url = "https://github.com/example/demo/pull/1"
  const cases = [
    { text: "{", reason: "the file is no JSON" },
    { text: JSON.stringify({ hostname: "github.com", owner: "example", repo: "demo" }), reason: "base" }
  ]
  for (const { text, reason } of cases) {
    writeFileSync(file, text)
    const operations = [
      repository.changedFiles(url, view).pipe(Effect.asVoid),
      repository.write("merge", url, view).pipe(Effect.asVoid),
      repository.write("update-branch", url, view).pipe(Effect.asVoid)
    ]
    for (const operation of operations) {
      const detail = await Effect.runPromise(operation.pipe(
        Effect.as("unexpected success"), Effect.catch((error) => Effect.succeed(error.detail)), Effect.provide(BunServices.layer)
      ))
      expect(detail).toContain(file + ": ")
      expect(detail).toContain(reason)
    }
  }
})

const claim = { beat: "beat-1", machine: "runner", account: "default", takenAt: "2026-01-01T00:00:00.000Z" }
const started = { at: "2026-01-01T00:00:01.000Z", log: "/tmp/sample-1.log" }
const asked = "2026-01-01T00:00:02.000Z"
const itemId = "sample-1.overdue-hold.2026-01-01T00_00_02_000Z"

const seedAssigned = (store: DispatchStore) => {
  const task = taskFor(store.homeId)
  const attemptId = "first"
  const question = { ...questionFor(task), attemptId }
  commit(store, (tx) => {
    ok(tx.insertTask({ ...task, kind: "ship", state: { kind: "assigned", attemptId } }))
    ok(tx.insertAttempt({ schema: "orc.attempt.v1", homeId: store.homeId, taskId: task.taskId, attemptId, revision: 1, runnerId: "runner", state: { kind: "finished", outcome: "succeeded", reason: "finished" } }))
    ok(tx.insertQuestion(question))
    ok(tx.putTaskDisplay(task.taskId, { claim, started }))
    ok(tx.putQuestionDisplay(question, { role: "parked", owner: "user", asked }))
  })
  return question
}

// The v1 CLI schemas and existing close/Inbox contracts are the oracle, not the SQLite row layout.
test("SQLite CLI preserves the JSON surfaces and immediately rejects a closed task's pending answer", () => onHome(async (home, store) => {
  const question = seedAssigned(store)
  const before: unknown = JSON.parse(await command(home, "backlog", ["--json"]))
  expect(before).toMatchObject({ schema: "orc.backlog.v1", tasks: [{ id: "sample-1", status: "started", claim, started }] })
  const inbox: unknown = JSON.parse(await command(home, "attention", ["--json"]))
  expect(inbox).toMatchObject({ schema: "orc.attention.v1", items: [{ id: itemId, kind: "review-question", asked, owner: "user", text: "Keep waiting?" }], decided: [] })
  await command(home, "backlog", ["close", "sample-1", "done", "Finished"])
  expect(ok(store.getQuestion(question))?.state.kind).toBe("withdrawn")
  const after: unknown = JSON.parse(await command(home, "backlog", ["--json"]))
  expect(after).toMatchObject({ schema: "orc.backlog.v1", tasks: [{ id: "sample-1", status: "closed", outcome: "done", reason: "Finished", claim, started, parked: null }] })
  const empty: unknown = JSON.parse(await command(home, "attention", ["--json"]))
  expect(empty).toMatchObject({ items: [], decided: [] })
  expect(await refusal(command(home, "attention", ["answer", itemId, "Continue"]))).toContain("no longer open")
  expect(await refusal(command(home, "backlog", ["answer", "sample-1", "overdue-hold=Continue"]))).toContain("task-closed")
  expect(existsSync(home + "/backlog")).toBe(false)
}))

const receiptCount = (home: string): number => {
  const db = new Database(home + "/dispatch.sqlite", { readonly: true })
  try {
    return db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM commands").get()?.count ?? -1
  } finally {
    db.close()
  }
}

test("replaying a held answer returns the receipt without a second write", () => onHome(async (home, store) => {
  const task = taskFor(store.homeId)
  commit(store, (tx) => { ok(tx.insertTask(task)) })
  await command(home, "backlog", ["hold", "sample-1", "--reason", "Pick a plan", "--question", "Which plan?"])
  const answer = ["answer", "sample-1", "--expect", "held", "--generation", "0", "question-1=Plan A"]
  const first = await command(home, "backlog", answer)
  const revision = ok(store.getTask(task))?.revision
  expect(ok(store.getTask(task))?.hold).toBeNull()
  expect(await command(home, "backlog", answer)).toBe(first)
  expect(receiptCount(home)).toBe(1)
  expect(ok(store.getTask(task))?.revision).toBe(revision)
  expect(await refusal(command(home, "backlog", [...answer.slice(0, -1), "question-1=Plan B"]))).toContain("command-conflict")
}))

test("a CLI edit cannot overwrite a revision committed while it reads input", () => onHome(async (home, store) => {
  const task = taskFor(store.homeId)
  commit(store, (tx) => { ok(tx.insertTask(task)) })
  const stdin = Effect.sync(() => {
    commit(store, (tx) => { ok(tx.updateTask(1, { ...task, revision: 2, title: "Concurrent update" })) })
    return "# Stale edit"
  })
  expect(await refusal(command(home, "backlog", ["edit", "sample-1", "-"], stdin))).toContain("Task revision changed: sample-1")
  expect(ok(store.getTask(task))?.title).toBe("Concurrent update")
}))

// The legacy reserveId contract is the oracle: a number handed out under ids/ is never handed out again.
test("SQLite add skips an imported reservation instead of reusing web-7", () => onHome(async (home, store) => {
  const task = { ...taskFor(store.homeId), taskId: "web-6", project: "web" }
  ok(store.importLegacySnapshot({ sourceHash: "reserved", tasks: [task], questions: [], taskDisplays: [], questionDisplays: [], inbox: [], numbers: [{ project: "web", next: 8 }] }))
  const quota = { provider: "keyed", command: ["orc-quota"], accounts: [{ name: "main", kind: "token-file", tokenFile: "/secrets/main-token" }], floorPercent: 15 }
  mkdirSync(home + "/backlog")
  writeFileSync(home + "/backlog/dispatch.json", JSON.stringify({ machines: [{ name: "mac", slots: 1, start: ["orc", "runner", "start"] }], quota }))
  writeFileSync(home + "/backlog/projects.json", JSON.stringify({ projects: [{ name: "web", checkouts: { mac: "/checkout" } }] }))
  const add = () => command(home, "backlog", ["add", "web", "-"], Effect.succeed("# Fix the form"))
  expect(await add()).toBe("added web-8 for web")
  expect(await add()).toBe("added web-9 for web")
}))

const writeLegacy = (home: string, folder: string, id: string, fields: string) => {
  mkdirSync(home + "/backlog/" + folder, { recursive: true })
  writeFileSync(home + "/backlog/" + folder + "/" + id + ".md",
    `---\nid: ${id}\ntitle: Task ${id}\nproject: orc\nmachine: null\ncreated: 2026-10-27T10:00:00.000Z\ndepends_on: []\n${fields}\n---\nKeep this body.\n`)
}

const boardTasks = async (home: string, backend: "legacy" | "sqlite"): Promise<unknown> => {
  const board = Schema.decodeUnknownSync(Schema.Struct({ tasks: Schema.Unknown }))(JSON.parse(await command(home, "backlog", ["--json"], Effect.succeed(""), backend)))
  return board.tasks
}

test("a staged migration does not activate and a switched home never creates or falls back from a missing SQLite file", () => onHome(async (home) => {
  const id = "orc-10"
  writeLegacy(home, "new", id, "hold_reason: Pick a plan")
  const source = home + "/backlog/new/" + id + ".md"
  const archived = readFileSync(source, "utf8")
  const run = (...words: string[]) => command(home, "backlog", words, Effect.succeed(""), "legacy")
  const legacy = await boardTasks(home, "legacy")
  expect(JSON.parse(await run("migrate", "--json"))).toMatchObject({ status: "matched", backend: "legacy", tasks: 1, questions: 1 })
  expect(existsSync(home + "/dispatch.active")).toBe(false)
  expect(JSON.parse(await run("migrate", "--activate", "--json"))).toMatchObject({ status: "matched", backend: "sqlite" })
  expect(await boardTasks(home, "legacy")).toEqual(legacy)
  await run("answer", id, "Plan A")
  expect(await boardTasks(home, "legacy")).toMatchObject([{ id, hold: { answer: { words: "Plan A" } } }])
  expect(readFileSync(source, "utf8")).toBe(archived)
  renameSync(home + "/dispatch.sqlite", home + "/dispatch.saved")
  expect(await refusal(run("--json"))).toContain("cannot open dispatch.sqlite")
  expect(existsSync(home + "/dispatch.sqlite")).toBe(false)
  renameSync(home + "/dispatch.saved", home + "/dispatch.sqlite")
  expect(await boardTasks(home, "legacy")).toMatchObject([{ id, hold: { answer: { words: "Plan A" } } }])
}))

const importedHome = async (home: string, store: DispatchStore): Promise<unknown> => {
  const legacy = await boardTasks(home, "legacy")
  const report = await Effect.runPromise(importLegacyBacklog(home + "/backlog", store).pipe(Effect.provide(BunServices.layer)))
  expect(report).toMatchObject({ status: "matched" })
  return legacy
}

// The legacy CLI's orc.backlog.v1 JSON over the same task files is the oracle for the imported board.
test("an imported closed done task keeps its claim and start instead of failing on a missing claim", () => onHome(async (home, store) => {
  writeLegacy(home, "closed", "orc-3", `beat: beat-1
taken_for: runner
account: default
taken_at: 2026-10-27T10:30:00.000Z
started_at: 2026-10-27T10:31:00.000Z
start_log: /tmp/orc-3.log
outcome: done
reason: Finished
pr: https://github.com/example/orc/pull/7
closed_at: 2026-10-27T11:00:00.000Z`)
  const legacy = await importedHome(home, store)
  expect(legacy).toMatchObject([{
    id: "orc-3", status: "closed", claim: { beat: "beat-1", machine: "runner", account: "default", takenAt: "2026-10-27T10:30:00.000Z" },
    started: { at: "2026-10-27T10:31:00.000Z", log: "/tmp/orc-3.log" }, closedAt: "2026-10-27T11:00:00.000Z"
  }])
  expect(await boardTasks(home, "sqlite")).toEqual(legacy)
}))

test("an imported parked question keeps its options, owner, recommendation and answer time instead of the task's created time", () => onHome(async (home, store) => {
  writeLegacy(home, "new", "orc-4", `parked_branch: orc/orc-4
parked_questions:
  - id: database
    text: Which database?
    asked_at: 2026-10-28T09:00:00.000Z
    owner: user
    recommendation: SQLite
    options:
      - text: SQLite
      - text: Postgres
    answer: SQLite
    answered_at: 2026-10-28T10:00:00.000Z
    decider: owner
  - id: region
    text: Which region?
    asked_at: 2026-10-28T09:05:00.000Z
    owner: user
    recommendation: eu
    options:
      - text: eu
      - text: us`)
  const legacy = await importedHome(home, store)
  expect(legacy).toMatchObject([{ parked: { branch: "orc/orc-4", questions: [
    { id: "database", asked: "2026-10-28T09:00:00.000Z", recommendation: "SQLite", options: [{ text: "SQLite" }, { text: "Postgres" }],
      answer: { words: "SQLite", at: "2026-10-28T10:00:00.000Z", decider: "owner" } },
    { id: "region", asked: "2026-10-28T09:05:00.000Z", recommendation: "eu", answer: null }
  ] } }])
  expect(await boardTasks(home, "sqlite")).toEqual(legacy)
  const inbox: unknown = JSON.parse(await command(home, "attention", ["--json"]))
  expect(inbox).toMatchObject({
    items: [{ task: "orc-4", asked: "2026-10-28T09:05:00.000Z", owner: "user" }],
    decided: [{ task: "orc-4", asked: "2026-10-28T09:00:00.000Z", owner: "user", answer: { words: "SQLite", at: "2026-10-28T10:00:00.000Z" } }]
  })
}))

test("an imported decision, landed task and holds render as the legacy board instead of a day late or without answers", () => onHome(async (home, store) => {
  writeLegacy(home, "closed", "orc-5", "kind: decision\noutcome: done\nreason: answered\nanswer: Go ahead\nanswered_at: 2026-10-29T10:00:00.000Z\ndecider: owner\nclosed_at: 2026-10-29T10:00:00.000Z")
  writeLegacy(home, "new", "orc-6", "hold_reason: Wait for the release\nhold_until: 2026-12-01\nheld_at: 2026-10-27T12:00:00.000Z")
  writeLegacy(home, "new", "orc-7", "hold_reason: Ask the owner\nheld_at: 2026-10-27T12:00:00.000Z\nanswer: Proceed\nanswered_at: 2026-10-28T12:00:00.000Z\ndecider: owner")
  writeLegacy(home, "closed", "orc-8", "landed_in: https://github.com/example/orc/pull/9\noutcome: done\nclosed_at: 2026-10-29T12:00:00.000Z\nposted_at: 2026-10-29T12:05:00.000Z")
  const legacy = await importedHome(home, store)
  expect(legacy).toMatchObject([
    { id: "orc-5", answer: { words: "Go ahead", at: "2026-10-29T10:00:00.000Z" } },
    { id: "orc-6", hold: { until: "2026-12-01" } },
    { id: "orc-7", hold: { answer: { words: "Proceed", at: "2026-10-28T12:00:00.000Z" } } },
    { id: "orc-8", postedAt: "2026-10-29T12:05:00.000Z" }
  ])
  expect(await boardTasks(home, "sqlite")).toEqual(legacy)
}))

// The legacy CLI's reply to the same held answer over the same task files is the oracle for the hold generation.
test("an imported hold with earlier history accepts the board's generation instead of refusing it as reheld", () => onHome(async (home, store) => {
  writeLegacy(home, "new", "orc-9", `hold_reason: Pick a region
held_at: 2026-10-27T12:00:00.000Z
hold_questions:
  - id: region
    text: Which region?
hold_history:
  - reason: Wait for the release
    until: null
    questions: []
    answer:
      words: Released
      at: 2026-10-26T12:00:00.000Z
      decider: owner`)
  await importedHome(home, store)
  expect(await boardTasks(home, "sqlite")).toMatchObject([{ id: "orc-9", hold: { history: [{ reason: "Wait for the release" }] } }])
  const answer = ["answer", "orc-9", "--expect", "held", "--generation", "1", "region=eu"]
  const legacy = await command(home, "backlog", answer, Effect.succeed(""), "legacy")
  expect(await command(home, "backlog", answer)).toBe(legacy)
}))
