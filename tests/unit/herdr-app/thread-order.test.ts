import { expect, test } from "bun:test"
import { guardJson } from "../../../packages/herdr-app/src/guard"
import { resolvePalette } from "../../../packages/herdr-app/src/nova-theme-values"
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

const kindLabel = /^(Hold|Question|Decision|Answer|Delivered|Withdrawn|Note)( .+)?$/

const rowsShown = async (entries: ReadonlyArray<{ readonly text: string }>): Promise<ReadonlyArray<readonly [string | undefined, string | undefined]>> => {
  const { readOnlyThread, threadEntry } = await import("../../../packages/herdr-app/src/thread-view")
  const told = guardJson(JSON.stringify({ ...exchange, entries }), thread)
  if (told.kind !== "ok") throw new Error(told.reason)
  const eventText = new Set(entries.map((entry) => entry.text))
  const t = resolvePalette({})
  return threadCards(told.value, task).map((card) => {
    const words = visibleWords(threadEntry(t, card, readOnlyThread))
    return [words.find((word) => kindLabel.test(word)), words.find((word) => eventText.has(word))] as const
  })
}

test("shows the 15:01 decision before the 17:27 answer instead of drawing the answer first under the 14:58 question", async () => {
  expect(await rowsShown(exchange.entries)).toEqual([
    ["Question changelog-not-updated", "Change `CHANGELOG.md`?\n- Accept\n- Edit by hand"],
    ["Decision changelog-not-updated", "escalated: Release needs the captain."],
    ["Answer changelog-not-updated", "Owner 2026-11-20: Accept."]
  ])
})

test("names its own question on a late answer instead of leaving it as a bare Answer under an intervening question or note", async () => {
  const laterQuestion = {
    at: "2026-11-20T15:05:00.000Z", who: "worker", kind: "question",
    id: "garden-1.tag-missing.2026-11-20T15_05_00_000Z", text: "Which tag should we use?"
  }
  const note = { at: "2026-11-20T16:00:00.000Z", who: "user", kind: "note", id: null, text: "The release is still waiting." }
  expect(await rowsShown([...exchange.entries.slice(0, 2), laterQuestion, note, ...exchange.entries.slice(2)])).toEqual([
    ["Question changelog-not-updated", "Change `CHANGELOG.md`?\n- Accept\n- Edit by hand"],
    ["Decision changelog-not-updated", "escalated: Release needs the captain."],
    ["Question tag-missing", "Which tag should we use?"],
    ["Note", "The release is still waiting."],
    ["Answer changelog-not-updated", "Owner 2026-11-20: Accept."]
  ])
})

test("names each question on decisions and answers made for two questions asked at once instead of drawing the first under the second", async () => {
  const first = "garden-1.changelog-not-updated.2026-11-20T14_58_00_000Z"
  const second = "garden-1.tag-missing.2026-11-20T14_58_00_000Z"
  const line = (at: string, who: string, kind: string, id: string, text: string) => ({ at: `2026-11-20T${at}:00.000Z`, who, kind, id, text })
  expect(await rowsShown([
    line("14:58", "worker", "question", first, "Change the changelog?"),
    line("14:58", "worker", "question", second, "Which tag should we use?"),
    line("15:01", "decider", "decision", first, "escalated: the changelog needs the captain."),
    line("15:01", "decider", "decision", second, "escalated: the tag needs the captain."),
    line("17:27", "user", "answer", first, "Accept."),
    line("17:30", "user", "answer", second, "Use v2.")
  ])).toEqual([
    ["Question changelog-not-updated", "Change the changelog?"],
    ["Question tag-missing", "Which tag should we use?"],
    ["Decision changelog-not-updated", "escalated: the changelog needs the captain."],
    ["Decision tag-missing", "escalated: the tag needs the captain."],
    ["Answer changelog-not-updated", "Accept."],
    ["Answer tag-missing", "Use v2."]
  ])
})
