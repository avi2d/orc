import { expect, test } from "bun:test"
import type { ChangedFile } from "../../../packages/herdr-app/src/changes"
import { changesTree, type ChangeNode } from "../../../packages/herdr-app/src/changes-tree"

const textFile = (path: string, added: number, deleted: number): ChangedFile =>
  ({ path, change: { kind: "text", added, deleted } })

test("groups the seven changed paths without repeating their shared folders", () => {
  const docs = textFile("docs/run/delivery-modes.md", 6, 0)
  const loop = textFile("packages/run/src/features/running-a-task/review-loop.ts", 6, 3)
  const turn = textFile("packages/run/src/features/running-a-task/review-turn.ts", 58, 18)
  const checkpoint = textFile("packages/run/src/features/running-a-task/review-wait-checkpoint.ts", 2, 1)
  const wait = textFile("packages/run/src/features/running-a-task/review-wait.ts", 1, 1)
  const finish = textFile("packages/run/src/features/running-a-task/run-finish.ts", 11, 8)
  const e2e = textFile("tests/e2e/orc-review-loop.test.ts", 18, 2)

  expect(changesTree([docs, loop, turn, checkpoint, wait, finish, e2e])).toEqual([
    { kind: "folder", name: "docs/run", path: "docs/run", children: [
      { kind: "file", name: "delivery-modes.md", file: docs }
    ] },
    { kind: "folder", name: "packages/run/src/features/running-a-task", path: "packages/run/src/features/running-a-task", children: [
      { kind: "file", name: "review-loop.ts", file: loop },
      { kind: "file", name: "review-turn.ts", file: turn },
      { kind: "file", name: "review-wait-checkpoint.ts", file: checkpoint },
      { kind: "file", name: "review-wait.ts", file: wait },
      { kind: "file", name: "run-finish.ts", file: finish }
    ] },
    { kind: "folder", name: "tests/e2e", path: "tests/e2e", children: [
      { kind: "file", name: "orc-review-loop.test.ts", file: e2e }
    ] }
  ] satisfies ReadonlyArray<ChangeNode>)
})

test("keeps sibling folders and same-named files distinct instead of flattening a branch", () => {
  const root = textFile("icon.svg", 2, 3)
  const nested = textFile("src/first folder/nested/icon.svg", 1, 0)
  const sibling: ChangedFile = { path: "src/second folder/icon.svg", change: { kind: "binary" } }

  expect(changesTree([root, nested, sibling])).toEqual([
    { kind: "file", name: "icon.svg", file: root },
    { kind: "folder", name: "src", path: "src", children: [
      { kind: "folder", name: "first folder/nested", path: "src/first folder/nested", children: [
        { kind: "file", name: "icon.svg", file: nested }
      ] },
      { kind: "folder", name: "second folder", path: "src/second folder", children: [
        { kind: "file", name: "icon.svg", file: sibling }
      ] }
    ] }
  ] satisfies ReadonlyArray<ChangeNode>)
})

test("shows no tree rows rather than an artificial root when there are no files", () => {
  expect(changesTree([])).toEqual([])
})
