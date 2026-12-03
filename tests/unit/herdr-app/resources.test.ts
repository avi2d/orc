import { describe, expect, test } from "bun:test"
import { DateTime, Schema } from "effect"
import { composedSessionQuota, composedSessionQuotaReport, decodeQuota, type QuotaProviderId, type QuotaReport, type Reading, SessionQuotaReport, type SubquoMapping, sessionQuotaReport, sessionQuotaViewOf, SessionsCodec, subscriptionOverview, subscriptionReport, type SnapshotFields, SnapshotReport, sessionQuotaView } from "@avi2dg/orc-schema"
import { fixture as fixtureText } from "../../lib/fixtures"
import { noOrcAccounts } from "../../lib/orc-quota"
import { ledgerOf } from "../../lib/quota-view-fixture"
import { quotaReadOf, reportFor, subquoReading } from "../../lib/quota-read"
import { type Guard, guardJson } from "../../../packages/herdr-app/src/guard"
import { type AccountRows, type QuotaWindow, type Subscriptions, type WindowRow, countdown, machineRows, machinesSnapshot, unreadLines, pastPace, runsOutAt, subscriptionRows, subscriptionsSnapshot } from "../../../packages/herdr-app/src/resources"

const fixture = await Bun.file(`${import.meta.dir}/../../fixtures/herdr-resources/two-machines.json`).text()
const machinesFixture = await Bun.file(`${import.meta.dir}/../../fixtures/herdr-resources/machine-overview.json`).text()

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour

const guarded = <A>(text: string, guard: Guard<A>): A => {
  const result = guardJson(text, guard)
  if (result.kind === "refused") throw new Error(result.reason)
  return result.value
}

const read = <A>(known: { readonly kind: "ok"; readonly value: A } | { readonly kind: "failed"; readonly reason: string }): A => {
  if (known.kind === "failed") throw new Error(known.reason)
  return known.value
}

const rowsOf = (text: string) => {
  const snapshot = guarded(text, machinesSnapshot)
  return machineRows(read(snapshot.machines), snapshot.queues)
}

const subscriptionsOf = (text: string): Subscriptions => read(guarded(text, subscriptionsSnapshot))

type QuotaStatus = SnapshotFields<"quota">["report"]["accounts"][number]["quota"]

const claudeUnread = (quota: QuotaStatus): string => {
  const document = Schema.decodeUnknownSync(SnapshotReport)(JSON.parse(fixture))
  const source = document.sources.quota
  if (source?.status !== "ok") throw new Error("the fixture holds no quota report")
  const report = {
    ...source.report,
    accounts: source.report.accounts.map((account) => account.title === "claude" ? { ...account, quota } : account),
    windows: source.report.windows.filter((window) => window.account.title !== "claude")
  }
  return JSON.stringify({ ...document, sources: { ...document.sources, quota: { ...source, report } } })
}

const windowsOf = (group: AccountRows | undefined): ReadonlyArray<WindowRow> => group?.kind === "windows" ? group.windows : []

const only = (windows: ReadonlyArray<QuotaWindow>): Subscriptions => ({ accounts: [], windows })

const remoteUnreachable = machinesFixture.replace(
  /("name": "build-box",\s*"reading": )\{[\s\S]*?"totalBytes": 2000381018112(?:\s*\}){5}/,
  '$1{ "kind": "unreachable", "reason": "ssh timed out" }'
)

const week: QuotaWindow = {
  account: "claude",
  label: "week",
  startsAt: "2026-03-01T00:00:00.000Z",
  resetsAt: "2026-03-08T00:00:00.000Z",
  usedPoints: 50,
  leftPoints: 50,
  elapsedFraction: 0.25
}

describe("a countdown", () => {
  test("under a minute or past reads now, not 0h 0m or a negative time", () => {
    expect(countdown(0)).toBe("now")
    expect(countdown(59_999)).toBe("now")
    expect(countdown(-5 * minute)).toBe("now")
    expect(countdown(minute)).toBe("0h 1m")
  })

  test("at 59 minutes reads 0h 59m, not a rounded 1h", () => {
    expect(countdown(59 * minute + 59_000)).toBe("0h 59m")
  })

  test("at 23 hours reads 23h 0m, not 0d 23h", () => {
    expect(countdown(23 * hour)).toBe("23h 0m")
  })

  test("at 3 days reads 3d 0h, not 72h 0m", () => {
    expect(countdown(3 * day)).toBe("3d 0h")
    expect(countdown(3 * day + 17 * hour + 59 * minute)).toBe("3d 17h")
  })
})

describe("runs out", () => {
  test("is hidden when the pace empties the window only after the reset", () => {
    const slow = { ...week, usedPoints: 20, leftPoints: 80 }
    expect(runsOutAt(slow)).toBeNull()
    expect(windowsOf(subscriptionRows(only([slow]), Date.parse(week.startsAt) + 1.75 * day)[0])[0]?.runsOut).toBeNull()
  })

  test("is hidden once the reset has passed, not shown as a red now for a window that is gone", () => {
    const rows = subscriptionRows(only([week]), Date.parse(week.resetsAt) + hour)
    expect(windowsOf(rows[0])[0]).toMatchObject({ resets: "now", runsOut: null })
  })

  test("counts down to when the pace empties the window, not to the reset", () => {
    expect(runsOutAt(week)).toBe(Date.parse(week.startsAt) + 3.5 * day)
    expect(windowsOf(subscriptionRows(only([week]), Date.parse(week.startsAt) + 1.75 * day)[0])[0]).toMatchObject({ resets: "5d 6h", runsOut: "1d 18h" })
  })
})

describe("a bar", () => {
  test("is not red while used sits exactly at its notch", () => {
    expect(pastPace({ ...week, usedPoints: 25, leftPoints: 75 })).toBe(false)
  })

  test("is red once used passes its notch, and not before", () => {
    expect(pastPace({ ...week, usedPoints: 26, leftPoints: 74 })).toBe(true)
    expect(pastPace({ ...week, usedPoints: 24, leftPoints: 76 })).toBe(false)
  })
})

describe("the subscriptions table", () => {
  test("names an account once over all its windows, not on every row", () => {
    const groups = subscriptionRows(subscriptionsOf(fixture), Date.parse("2026-03-02T12:00:00.000Z"))
    expect(groups.map((group) => [group.account, windowsOf(group).map((row) => row.label)])).toEqual([
      ["claude", ["session", "week"]],
      ["codex", ["week"]]
    ])
    expect(windowsOf(groups[0])[0]).toMatchObject({ usedPercent: 60, red: true, resets: "3h 0m", runsOut: "1h 20m" })
  })

  test("keeps an account whose quota read failed, with the report's reason, instead of dropping its row", () => {
    const text = claudeUnread({ status: "unreachable", detail: "quota-axi read no claude usage" })
    expect(() => Schema.decodeUnknownSync(SnapshotReport)(JSON.parse(text))).not.toThrow()
    expect(subscriptionRows(subscriptionsOf(text), Date.parse("2026-03-02T12:00:00.000Z")).map((group) => group.kind === "unread" ? [group.account, group.reason] : [group.account])).toEqual([
      ["claude", "quota-axi read no claude usage"],
      ["codex"]
    ])
  })

  test("keeps an account the report reads as ok but holds no window for, instead of dropping its row", () => {
    const text = claudeUnread({ status: "ok" })
    expect(() => Schema.decodeUnknownSync(SnapshotReport)(JSON.parse(text))).not.toThrow()
    expect(subscriptionRows(subscriptionsOf(text), Date.parse("2026-03-02T12:00:00.000Z"))[0]).toEqual({
      kind: "unread", account: "claude", reason: "the quota report holds no window for it"
    })
  })

  test("refuses a window with no elapsedFraction rather than drawing a bar with no notch", () => {
    const text = fixture.replace('"elapsedFraction": 0.4,', "")
    expect(guardJson(text, subscriptionsSnapshot)).toEqual({ kind: "refused", reason: "sources.quota.report.windows[0].elapsedFraction is missing" })
  })
})

describe("the subscriptions table over a subquo reading", () => {
  const subquoRead = fixtureText("subquo/fresh-read.json")
  const readAt = DateTime.makeUnsafe("2026-11-27T09:35:00.000Z")
  const opencodeGo = { provider: "opencode-go", accountKey: "default", subquoId: "opencode-go" } as const

  const viewOf = (quota: Reading<QuotaReport>) =>
    sessionQuotaView({
      quota: quotaReadOf(quota),
      orcQuota: noOrcAccounts(readAt),
      panes: undefined,
      processes: undefined,
      ledger: ledgerOf([]),
      sessions: [],
      sessionOfFile: new Map(),
      unmatched: [],
      now: readAt,
      timeZone: DateTime.zoneMakeNamedUnsafe("UTC")
    })

  const rowsFrom = (view: ReturnType<typeof viewOver>) => {
    const quota = { status: "ok", report: composedSessionQuotaReport(view, "mac") }
    const text = JSON.stringify({ schemaVersion: 1, generatedAt: DateTime.formatIso(readAt), machine: "mac", sources: { quota } })
    expect(() => Schema.decodeUnknownSync(SnapshotReport)(JSON.parse(text))).not.toThrow()
    return subscriptionRows(subscriptionsOf(text), DateTime.toEpochMillis(readAt))
  }

  const viewOver = (providers: ReadonlyArray<QuotaProviderId>, mappings: ReadonlyArray<SubquoMapping> = []) =>
    viewOf(subquoReading(subquoRead, readAt, providers, mappings))

  const rowsOver = (providers: ReadonlyArray<QuotaProviderId>, mappings: ReadonlyArray<SubquoMapping> = []) =>
    rowsFrom(viewOver(providers, mappings)).map((group) =>
      [group.account, group.kind === "unread" ? group.reason : group.windows.map((row) => [row.label, row.usedPercent] as const)])

  test("keeps a subquo window with no cycle instead of dropping it from the table", () => {
    const view = viewOver(["opencode-go"], [opencodeGo])
    const expected = [
      { label: "rolling", usedPercent: 0, resets: "3h 21m", notch: null, red: false, runsOut: null },
      { label: "week", usedPercent: 9, resets: "2d 14h" },
      { label: "month", usedPercent: 71, resets: "11d 1h", notch: null, red: false, runsOut: null }
    ]
    const assertRows = (reading: typeof view) => {
      const groups = rowsFrom(reading)
      expect(groups.map((group) => group.account)).toEqual(["opencode-go"])
      expect(windowsOf(groups[0])).toMatchObject(expected)
    }
    assertRows(view)
    const report = Schema.decodeUnknownSync(SessionQuotaReport)(JSON.parse(JSON.stringify(sessionQuotaReport(view))))
    expect(report.windows.map((window) => [window.id, window.usedPoints, window.resetsAt])).toEqual([
      ["rolling", 0, "2026-11-27T12:56:43.000Z"],
      ["weekly", 9, "2026-11-30T00:00:00.000Z"],
      ["monthly", 71, "2026-12-08T10:59:08.000Z"]
    ])
    const remote = sessionQuotaViewOf(report, "remote")
    if (remote.kind !== "ok") throw new Error(remote.issue)
    assertRows(remote.value)
    const saved = Schema.toCodecJson(SessionsCodec)
    const cached = Schema.decodeUnknownSync(saved)(JSON.parse(JSON.stringify(Schema.encodeSync(saved)(view))))
    assertRows(cached)
    assertRows(composedSessionQuota(view, "mac", [{ name: "remote", reading: { kind: "ok", value: remote.value } }]))
  })

  test("shows the week of a Claude account mapped to the default key under plain claude, not an account with windows read as holding none", () => {
    expect(rowsOver(["claude"], [{ provider: "claude", accountKey: "default", subquoId: "main" }])).toEqual([["claude", [["week", 30]]]])
  })

  test("titles the sole unmapped Claude login plain claude, as a log read of it is, not by its subquo ID", () => {
    expect(rowsOver(["claude"])).toEqual([["claude", [["week", 30]]]])
  })

  test("keeps a failed Claude login mapped to the default key its own row, not merged into the other login's windows", () => {
    const mainStaleWorkFresh = JSON.stringify({
      version: "subquo.v1",
      writtenAt: "2026-11-27T09:34:09.533Z",
      accounts: [
        { id: "main", provider: "claude", observation: { status: "stale", observedAt: "2026-11-27T09:00:00.000Z", source: "provider", code: "auth_required", windows: [{ id: "weekly", scope: "all", percentLeft: 70, resetsAt: "2026-12-01T04:00:00.337Z" }] } },
        { id: "work", provider: "claude", observation: { status: "fresh", observedAt: "2026-11-27T09:34:08.853Z", validUntil: "2026-11-27T09:36:08.853Z", source: "provider", windows: [{ id: "weekly", scope: "all", percentLeft: 60, resetsAt: "2026-12-01T04:00:00.337Z" }] } }
      ]
    })
    const view = viewOf(subquoReading(mainStaleWorkFresh, readAt, ["claude"], [{ provider: "claude", accountKey: "default", subquoId: "main" }]))
    expect(subscriptionOverview(subscriptionReport(view.accounts, view.now), []).accounts).toEqual([
      { title: "claude", quota: { status: "unreachable", detail: "subquo reads main stale: auth_required" } },
      { title: "claude work", quota: { status: "ok" } }
    ])
  })

  test("labels the week of a Codex account only subquo reads as week, not as weekly", () => {
    expect(rowsOver(["codex"])).toEqual([["codex", [["week", 70]]]])
  })

  test("keeps the month label and forecast on one row instead of adding a peer's monthly row", () => {
    const local = viewOver(["opencode-go"])
    const decoded = decodeQuota(reportFor(["opencode-go"], fixtureText("quota-axi/full.json")))
    if (decoded.kind !== "ok") throw new Error(decoded.issue)
    const sameReset = DateTime.makeUnsafe("2026-12-08T10:59:08.000Z")
    const sameReading = new Map([
      ["rolling", { resetsAt: DateTime.makeUnsafe("2026-11-27T12:56:43.000Z"), percentRemaining: 100 }],
      ["weekly", { resetsAt: DateTime.makeUnsafe("2026-11-30T00:00:00.000Z"), percentRemaining: 91 }],
      ["monthly", { resetsAt: sameReset, percentRemaining: 29 }]
    ])
    const remote = viewOf({ kind: "ok", capturedAt: readAt, value: {
      ...decoded.value,
      providers: decoded.value.providers.map((entry) => "kind" in entry ? entry : {
        ...entry,
        windows: entry.windows.map((window) => ({ ...window, ...sameReading.get(window.id) }))
      })
    } })
    const composed = composedSessionQuota(local, "mac", [{ name: "remote", reading: { kind: "ok", value: remote } }])
    const compact = subscriptionOverview(subscriptionReport(local.accounts, local.now), [
      { name: "remote", reading: { kind: "ok", value: subscriptionReport(remote.accounts, remote.now) } }
    ])
    const rows = subscriptionRows(subscriptionsOf(JSON.stringify({ schemaVersion: 1, sources: { quota: { status: "ok", report: compact } } })), DateTime.toEpochMillis(readAt))
    expect(rows.map((group) => [group.account, windowsOf(group).map((row) => [row.label, row.usedPercent, row.runsOut])])).toEqual([
      ["opencode-go", [["rolling", 0, null], ["week", 9, null], ["month", 71, "8d 3h"]]]
    ])
    expect(compact.windows.find((window) => window.resetsAt === DateTime.formatIso(sameReset))?.startsAt)
      .toBe("2026-11-07T10:59:08.000Z")
    const monthly = composed.accounts
      .flatMap((account) => account.body.kind === "windows" ? account.body.windows : [])
      .filter((window) => window.id === "monthly")
    expect(monthly.map((window) => window.startsAt === null ? null : DateTime.formatIso(window.startsAt))).toEqual(["2026-11-07T10:59:08.000Z"])
  })
})

describe("the machines table", () => {
  test("shows both machines, not only this one", () => {
    expect(rowsOf(machinesFixture)).toEqual([
      {
        name: "local",
        cores: { kind: "value", text: "10", alert: false },
        load: { kind: "value", text: "4.06", alert: false },
        memory: { kind: "value", text: "8 / 16 GiB", alert: false },
        disk: { kind: "value", text: "370 / 460 GiB", alert: false },
        runs: { kind: "value", text: "2", alert: false }
      },
      {
        name: "build-box",
        cores: { kind: "value", text: "16", alert: false },
        load: { kind: "value", text: "18.50", alert: true },
        memory: { kind: "value", text: "40 / 64 GiB", alert: false },
        disk: { kind: "value", text: "1200 / 1863 GiB", alert: false },
        runs: { kind: "value", text: "1", alert: false }
      }
    ])
  })

  test("marks an unreachable machine's cells unread, not zero", () => {
    const remote = rowsOf(remoteUnreachable)[1]
    expect(remote.load).toEqual({ kind: "failed", reason: "ssh timed out" })
    expect(remote.runs).toEqual({ kind: "value", text: "1", alert: false })
  })

  test("says an unreachable machine's reason once, not once for every cell", () => {
    expect(unreadLines(rowsOf(remoteUnreachable))).toEqual(["build-box: ssh timed out"])
  })

  test("names the unread cells when others on the machine read, not the whole machine", () => {
    const value = { kind: "value", text: "1", alert: false } as const
    const down = { kind: "failed", reason: "no df" } as const
    const row = { name: "local", cores: value, load: value, memory: down, disk: down, runs: value }
    expect(unreadLines([row])).toEqual(["local memory, disk: no df"])
  })

  test("refuses a negative run count rather than showing it", () => {
    const text = machinesFixture.replace('"value": 2', '"value": -2')
    expect(guardJson(text, machinesSnapshot)).toEqual({ kind: "refused", reason: "sources.queues.machines[0].runs.value is -2, not a nonnegative integer" })
  })
})
