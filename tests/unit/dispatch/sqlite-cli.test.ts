import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import * as BunServices from "@effect/platform-bun/BunServices"
import { Console, Effect } from "effect"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { parseDispatchArgs } from "../../../packages/run/src/app/dispatch-args"
import { type DispatchPlace, runDispatch } from "../../../packages/run/src/app/dispatch-cli"
import type { DispatchStore } from "../../../packages/run/src/entities/dispatch-store/index"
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

const command = async (home: string, group: "backlog" | "attention", argv: ReadonlyArray<string>, stdin: DispatchPlace["stdin"] = Effect.succeed("")) => {
  const args = parseDispatchArgs(group, argv)
  if (args.kind === "UsageError") throw new Error(args.detail)
  const place: DispatchPlace = { home, cwd: home, env: {}, self: ["orc"], stdin, stdinIsTerminal: false, stdoutIsTerminal: false }
  const lines: string[] = []
  const capture: Console.Console = { ...console, log: (line: unknown) => { lines.push(String(line)) } }
  await Effect.runPromise(runDispatch(args, place, "sqlite").pipe(
    Effect.provide(BunServices.layer), Effect.provideService(Console.Console, capture)
  ))
  return lines.join("\n")
}

const refusal = (run: Promise<string>): Promise<string> =>
  run.then((out) => "no refusal: " + out, (cause: unknown) => String(cause))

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
  ok(store.importLegacySnapshot({ sourceHash: "reserved", tasks: [task], questions: [], details: [], numbers: [{ project: "web", next: 8 }] }))
  const quota = { provider: "keyed", command: ["orc-quota"], accounts: [{ name: "main", kind: "token-file", tokenFile: "/secrets/main-token" }], floorPercent: 15 }
  mkdirSync(home + "/backlog")
  writeFileSync(home + "/backlog/dispatch.json", JSON.stringify({ machines: [{ name: "mac", slots: 1, start: ["orc", "runner", "start"] }], quota }))
  writeFileSync(home + "/backlog/projects.json", JSON.stringify({ projects: [{ name: "web", checkouts: { mac: "/checkout" } }] }))
  const add = () => command(home, "backlog", ["add", "web", "-"], Effect.succeed("# Fix the form"))
  expect(await add()).toBe("added web-8 for web")
  expect(await add()).toBe("added web-9 for web")
}))
