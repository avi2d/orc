import { expect, test } from "bun:test"
import { guardJson } from "../../../packages/herdr-app/src/guard"
import { resolvePalette } from "../../../packages/herdr-app/src/palette-values"
import type { TaskDetail } from "../../../packages/herdr-app/src/task"
import { thread } from "../../../packages/herdr-app/src/task-guard"
import { threadCards } from "../../../packages/herdr-app/src/thread"
import exchange from "../../fixtures/herdr-thread/changelog.json"
import { nodes } from "./gpui-fakes"

const task: TaskDetail = {
  id: exchange.task,
  title: "Review the release entry",
  kind: "ship",
  body: "",
  created: "2026-11-20T14:00:00.000Z",
  priority: null,
  parent: null,
  dependsOn: [],
  prState: null,
  hold: null,
  parked: null,
  state: { status: "started", account: "main", started: "2026-11-20T14:01:00.000Z" }
}

const visibleWords = (element: object | string): ReadonlyArray<string> =>
  typeof element === "string" ? [element] : nodes.get(element)?.kids.flatMap(visibleWords) ?? []

const orderShown = async (entries: ReadonlyArray<{ readonly text: string }>): Promise<ReadonlyArray<string>> => {
  const { readOnlyThread, threadEntry } = await import("../../../packages/herdr-app/src/thread-view")
  const told = guardJson(JSON.stringify({ ...exchange, entries }), thread)
  if (told.kind !== "ok") throw new Error(told.reason)
  const eventText = new Set(entries.map((entry) => entry.text))
  const t = resolvePalette({})
  return threadCards(told.value, task).flatMap((card) =>
    visibleWords(threadEntry(t, card, readOnlyThread)).filter((words) => eventText.has(words)))
}

test("shows the 15:01 decision before the 17:27 answer instead of drawing the answer first under the 14:58 question", async () => {
  expect(await orderShown(exchange.entries)).toEqual([
    "Change `CHANGELOG.md`?\n- Accept\n- Edit by hand",
    "escalated: Release needs the captain.",
    "Owner 2026-11-20: Accept."
  ])
})

test("does not pull a late answer ahead of an intervening question or note", async () => {
  const laterQuestion = {
    at: "2026-11-20T15:05:00.000Z", who: "worker", kind: "question",
    id: "garden-1.changelog-not-updated.2026-11-20T15_05_00_000Z", text: "Which tag should we use?"
  }
  const note = { at: "2026-11-20T16:00:00.000Z", who: "user", kind: "note", id: null, text: "The release is still waiting." }
  expect(await orderShown([...exchange.entries.slice(0, 2), laterQuestion, note, ...exchange.entries.slice(2)])).toEqual([
    "Change `CHANGELOG.md`?\n- Accept\n- Edit by hand",
    "escalated: Release needs the captain.",
    "Which tag should we use?",
    "The release is still waiting.",
    "Owner 2026-11-20: Accept."
  ])
})
