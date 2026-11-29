import { expect, test } from "bun:test"
import type { ThreadLine } from "../../../packages/herdr-app/src/thread"
import { click, cx, documents, emitInput, executed, find, nodes, openTask, sharedValues, spawned, typeIn } from "./gpui-fakes"

const wordsOf = (element: object | string): ReadonlyArray<string> =>
  typeof element === "string" ? [element] : nodes.get(element)?.kids.flatMap(wordsOf) ?? []

test.each([
  { kind: "hold", gesture: "send" },
  { kind: "hold", gesture: "enter" },
  { kind: "question", gesture: "send" },
  { kind: "question", gesture: "enter" },
  { kind: "question", gesture: "option" }
] as const)("a reused $kind key accepts $gesture instead of retaining an old Answer recorded lock", async ({ kind, gesture }) => {
  const { default: OrcTask } = await import("../../../packages/herdr-app/mods/orc-task/main")
  const { selectedTaskKey } = await import("../../../packages/herdr-app/src/views")
  const id = "garden-42"
  const previousSelection = sharedValues.get(selectedTaskKey)
  sharedValues.set(selectedTaskKey, id)
  const panel = new OrcTask()
  panel.shownTask = id
  const firstAt = "2026-11-20T10:00:00Z"
  const key = kind === "hold" ? "hold-1" : "question-hold-1/R1"
  const command = kind === "hold" ? `orc backlog answer ${id} Accept` : `orc backlog answer ${id} R1=Accept`
  const showHold = async (generation: number, at: string, keepAnswered: boolean) => {
    const questions = kind === "hold" ? [] : [{ id: "R1", text: "Continue?\nA) Accept", asked: at, answer: null }]
    documents.set("orc backlog --json", { schema: "orc.backlog.v1", tasks: [{
      ...openTask(id), hold: { reason: "Review", until: null, at, questions, answer: null }
    }] })
    const hold: ThreadLine = { who: "user", kind: "hold", text: "Review", at, id: null, holdId: `hold-${generation}` }
    const active: ReadonlyArray<ThreadLine> = kind === "hold" ? [hold] : [
      hold, { who: "user", kind: "question", text: "Continue?\nA) Accept", at, id: `hold-${generation}/R1` }
    ]
    const settled: ReadonlyArray<ThreadLine> = keepAnswered ? [
      { who: "user", kind: "hold", text: "Review", at: firstAt, id: null, holdId: "hold-1" },
      ...(kind === "hold" ? [] : [{ who: "user", kind: "question", text: "Continue?\nA) Accept", at: firstAt, id: "hold-1/R1" } as const]),
      { who: "user", kind: "answer", text: "Accept", at: firstAt, id: kind === "hold" ? null : "hold-1/R1", holdId: "hold-1" }
    ] : []
    documents.set(`orc backlog thread ${id} --json`, { schema: "orc.thread.v1", task: id, entries: [...settled, ...active] })
    panel.reading = await panel.load()
    panel.syncBoxes(cx)
  }
  documents.set("orc runs --json", { schema: "orc.runs.v1", runs: [], queued: [] })
  documents.set("orc runs --json --local", { schema: "orc.runs.v1", runs: [] })
  documents.set(command, "recorded")
  executed.length = 0
  spawned.length = 0
  try {
    await showHold(1, firstAt, false)
    typeIn(panel.boxes.get(key), "Accept")
    click(find(panel.render(), `send-${key}`))
    await Promise.all(spawned)
    expect(wordsOf(panel.render())).toContain("Answer recorded")
    await showHold(2, "2026-11-20T11:00:00Z", true)
    await showHold(1, "2026-11-20T12:00:00Z", false)
    expect(wordsOf(panel.render())).not.toContain("Answer recorded")
    const box = panel.boxes.get(key)
    if (box === undefined) throw new Error("Missing answer box")
    typeIn(box, "Accept")
    if (gesture === "send") click(find(panel.render(), `send-${key}`))
    else if (gesture === "enter") emitInput(box, "submit")
    else click(find(panel.render(), `option-${key}-A`))
    await Promise.all(spawned)
    expect(executed.filter((line) => line === command)).toEqual([command, command])
  } finally {
    for (const line of ["orc backlog --json", "orc runs --json", "orc runs --json --local", `orc backlog thread ${id} --json`, command]) documents.delete(line)
    if (previousSelection === undefined) sharedValues.delete(selectedTaskKey)
    else sharedValues.set(selectedTaskKey, previousSelection)
    for (const box of panel.boxes.values()) box.release()
  }
})
