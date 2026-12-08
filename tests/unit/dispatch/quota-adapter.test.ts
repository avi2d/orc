import { expect, test } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunServices } from "@effect/platform-bun"
import { Effect, Layer, Result } from "effect"
import { TestClock } from "effect/testing"
import { type AdapterRequestV1, decodeAdapterResponse } from "../../../packages/run/src/shared/dispatch-contract/index"
import { quotaPercentAt, runQuotaAdapter } from "../../../packages/run/src/shared/quota-source/index"

type Request = typeof AdapterRequestV1.Type

const observedAt = "2026-12-08T12:00:00.000Z"
const validUntil = "2026-12-08T12:02:00.000Z"
const expires = Date.parse(validUntil)
const quota = (objectId: string) => ({ kind: "quota", objectId })

const snapshot = (deadline: string, resetsAt = "2026-12-09T12:00:00.000Z") => ({
  version: "subquo.v1",
  writtenAt: observedAt,
  accounts: [{
    id: "main", provider: "claude",
    observation: {
      status: "fresh", source: "provider", observedAt, validUntil: deadline,
      windows: [
        { id: "weekly", scope: "all", percentLeft: 79, resetsAt },
        { id: "opus-weekly", scope: "opus", percentLeft: 1, resetsAt }
      ]
    }
  }]
})

const request = (queries: Request["queries"], commands: Request["commands"] = []): string =>
  JSON.stringify({ schema: "orc.adapter.request.v1", queries, commands } satisfies Request)

const withSource = async (document: unknown, body: (program: string, calls: string) => Promise<void>): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), "orc-quota-adapter-"))
  const program = join(dir, "subquo")
  const calls = join(dir, "calls")
  try {
    await writeFile(calls, "")
    await writeFile(join(dir, "snapshot.json"), JSON.stringify(document))
    await writeFile(program, [
      "#!/bin/sh",
      'printf "%s\\n" "$*" >> "${0%/*}/calls"',
      '[ "$#" -eq 2 ] && [ "$1" = read ] && [ "$2" = --json ] || exit 9',
      'exec cat "${0%/*}/snapshot.json"',
      ""
    ].join("\n"), { mode: 0o755 })
    await body(program, calls)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const usingClock = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>, now: number): Promise<A> =>
  Effect.runPromise(Effect.andThen(TestClock.setTime(now), effect).pipe(
    Effect.provide(Layer.merge(BunServices.layer, TestClock.layer()))
  ))

const exchange = (input: string, program: string, now: number) => usingClock(
  runQuotaAdapter(input, program).pipe(Effect.flatMap((response) => decodeAdapterResponse(JSON.stringify(response)))),
  now
)

test("empty and unsupported requests do not start a quota read or refresh", async () => {
  await withSource(snapshot(validUntil), async (program, calls) => {
    expect(await exchange(request([]), program, expires - 1)).toEqual({
      schema: "orc.adapter.response.v1", observations: [], results: []
    })
    const key = { schema: "orc.command-key.v1", homeId: "home-a", taskId: "task-a", attemptId: null, action: "refresh" } as const
    const response = await exchange(
      request([{ kind: "load", objectId: "main" }], [{ kind: "execute", key, operation: "refresh", input: {} }]),
      program, expires - 1
    )
    expect(response.observations[0]?.reading.status).toBe("unsupported")
    expect(response.results).toMatchObject([{ key, outcome: { status: "unsupported" } }])
    expect(await readFile(calls, "utf8")).toBe("")
  })
})

test("an unknown request version cannot start a quota read even with a quota query", async () => {
  await withSource(snapshot(validUntil), async (program, calls) => {
    const input = JSON.stringify({ schema: "orc.adapter.request.v2", queries: [quota("main")], commands: [] })
    expect(Result.isFailure(await usingClock(Effect.result(runQuotaAdapter(input, program)), expires - 1))).toBe(true)
    expect(await readFile(calls, "utf8")).toBe("")
  })
})

test("a batch reads one snapshot instead of spawning once per account or dropping fresh evidence for a missing account", async () => {
  await withSource(snapshot(validUntil), async (program, calls) => {
    const response = await exchange(request([quota("main"), quota("missing")]), program, expires - 1)
    expect(await readFile(calls, "utf8")).toBe("read --json\n")
    expect(response.observations).toMatchObject([
      { kind: "quota", objectId: "main", reading: { status: "fresh", observedAt: Date.parse(observedAt), value: { remainingPercent: 79, validUntil: expires } } },
      { kind: "quota", objectId: "missing", reading: { status: "unknown" } }
    ])
    const [main] = response.observations
    if (main === undefined) throw new Error("main has no observation")
    expect(quotaPercentAt(main, expires - 1)).toBe(79)
    expect(quotaPercentAt(main, expires)).toBeUndefined()
  })
})

test.each([
  ["at validUntil", snapshot(validUntil), expires],
  ["after the published maximum age despite a later claimed deadline", snapshot("2026-12-08T12:10:00.000Z"), expires],
  ["at the first reset despite a later claimed deadline", snapshot(validUntil, "2026-12-08T12:01:00.000Z"), Date.parse("2026-12-08T12:01:00.000Z")]
] as const)("quota has no capacity %s instead of treating the cached percent as permission", async (_label, document, now) => {
  await withSource(document, async (program) => {
    const response = await exchange(request([quota("main")]), program, now)
    expect(response.observations).toMatchObject([{ reading: { status: "stale", value: null } }])
  })
})

test("a reading dated in the future or without timestamps cannot become fresh quota", async () => {
  const untimed = { schema: "orc.quota.v1", accounts: [{ name: "main", remainingPercent: 79 }] }
  for (const document of [snapshot(validUntil), untimed]) {
    await withSource(document, async (program) => {
      const response = await exchange(request([quota("main")]), program, Date.parse(observedAt) - 1)
      expect(response.observations).toMatchObject([{ reading: { status: "unknown" } }])
    })
  }
})
