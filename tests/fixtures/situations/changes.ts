import { Effect } from "effect"
import { taskBranch } from "../../../packages/run/src/entities/backlog/index"
import { fixtureTime, situations } from "./manifest"
import type { SavedReply } from "./routes"
import { writeRun } from "./seed-run"
import { claim, task, writeTask } from "./seed-task"

const fixture = "agents-changes"
const checkout = "/fixture/garden"
const base = "1212121212121212121212121212121212121212"
const head = "3434343434343434343434343434343434343434"
const branch = taskBranch(situations[fixture].task)

export const seedChanges = Effect.fnUntraced(function*(home: string) {
  const { task: id, run } = situations[fixture]
  const record = task(id, "Review the garden changes", "Review the seven changed files.", fixtureTime(fixture, -30))
  const started = fixtureTime(fixture, -20)
  yield* writeTask(home + "/backlog", {
    ...record,
    state: { kind: "started", claim: claim(started), started: { at: started, log: home + "/backlog/logs/" + id + ".log" } }
  })
  const saved = yield* writeRun(home, record, {
    id: run, branch, started, end: { status: "running" }, log: "Reviewing the changed files.", worktree: checkout
  })
  return { tasks: [record.spec.id], runs: [saved] }
})

const changes = [
  { path: "docs/run/delivery-modes.md", added: 6, deleted: 0, title: "Describe the delivery review" },
  { path: "packages/run/src/features/running-a-task/review-loop.ts", added: 6, deleted: 3, title: "Keep the review loop" },
  { path: "packages/run/src/features/running-a-task/review-turn.ts", added: 58, deleted: 18, title: "Read the next review turn" },
  { path: "packages/run/src/features/running-a-task/review-wait-checkpoint.ts", added: 2, deleted: 1, title: "Save the review checkpoint" },
  { path: "packages/run/src/features/running-a-task/review-wait.ts", added: 1, deleted: 1, title: "Wait for a reviewer" },
  { path: "packages/run/src/features/running-a-task/run-finish.ts", added: 11, deleted: 8, title: "Finish the run" },
  { path: "tests/e2e/orc-review-loop.test.ts", added: 18, deleted: 2, title: "Check the review loop" }
] as const

const reply = (command: string, args: ReadonlyArray<string>, stdout: string): SavedReply =>
  ({ command, args, reply: { code: 0, stdout, stderr: "" } })

const git = (args: ReadonlyArray<string>, stdout: string): SavedReply =>
  reply("git", ["-C", checkout, ...args], stdout)

export const changesReplies: ReadonlyArray<SavedReply> = [
  reply("test", ["-d", checkout], ""),
  git(["rev-parse", "--verify", branch], head + "\n"),
  git(["merge-base", head, "origin/HEAD"], base + "\n"),
  git(["diff", "--numstat", "-z", "--no-renames", base, head], changes.map(({ path, added, deleted }) =>
    added.toString() + "\t" + deleted.toString() + "\t" + path + "\0").join("")),
  ...changes.map(({ path, title, added, deleted }) => git(
    ["--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", base, head, "--", path],
    [`@@ -1,${deleted + 1} +1,${added + 1} @@`, " Fixture context", "+" + title,
      ...Array.from({ length: added - 1 }, (_, line) => "+New line " + (line + 2).toString()),
      ...Array.from({ length: deleted }, (_, line) => "-Old line " + (line + 1).toString()), ""
    ].join("\n")
  ))
]
