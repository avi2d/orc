import { expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { orcOk, runnerTimeout, withFixture } from "../runner-helpers"

test("answering an attention item writes owner attribution instead of leaving the decider unknown", async () => {
  await withFixture(async (fixture) => {
    const dir = join(fixture.home, "backlog", "attention")
    const file = join(dir, "run-failure.json")
    await mkdir(dir, { recursive: true })
    await writeFile(file, JSON.stringify({
      kind: "run-died",
      task: "example-1",
      text: "The run stopped",
      asked: "2026-11-20T10:00:00Z",
      owner: "user",
      state: { kind: "open" }
    }))
    expect(await orcOk(fixture, ["attention", "answer", "run-failure", "Check the log before retrying"])).toBe("answered run-failure\n")
    const stored: unknown = JSON.parse(await readFile(file, "utf8"))
    expect(stored).toMatchObject({
      state: { kind: "closed", answer: { words: "Check the log before retrying", decider: "owner" } }
    })
  })
}, runnerTimeout)

test("the attention answer help example closes the run-died item instead of pointing to a missing id", async () => {
  await withFixture(async (fixture) => {
    const id = "orc-9.run-died.2026-11-20T12_00_00_000Z"
    const dir = join(fixture.home, "backlog", "attention")
    const file = join(dir, id + ".json")
    await mkdir(dir, { recursive: true })
    await writeFile(file, JSON.stringify({
      kind: "run-died",
      task: "orc-9",
      text: "The run stopped",
      asked: "2026-11-20T12:00:00.000Z",
      owner: "user",
      state: { kind: "open" }
    }))
    const help = await orcOk(fixture, ["attention", "answer", "--help"])
    const example = help.split("\n").map((line) => line.trim()).find((line) => line.startsWith("orc attention answer "))
    if (example === undefined) {
      throw new Error("orc attention answer --help prints no example")
    }
    expect(await orcOk(fixture, example.split(/\s+/).slice(1))).toBe("answered " + id + "\n")
    const stored: unknown = JSON.parse(await readFile(file, "utf8"))
    expect(stored).toMatchObject({ state: { kind: "closed" } })
  })
}, runnerTimeout)
