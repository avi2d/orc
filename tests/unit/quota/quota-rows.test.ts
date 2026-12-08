import { describe, expect, test } from "bun:test";
import { DateTime } from "effect";
import type { QuotaWindow } from "@avi2dg/orc-schema";
import { quotaLines } from "@avi2dg/orc-quota";
import { type Line, lineWidth, plain } from "@avi2dg/orc-quota";
import type { QuotaBlock, QuotaBlockBody } from "@avi2dg/orc-schema";

const reportedAt = DateTime.makeUnsafe("2026-10-13T20:00:00Z");
const now = DateTime.makeUnsafe("2026-10-13T20:30:00Z");
const inHours = (hours: number) => DateTime.makeUnsafe(DateTime.toEpochMillis(reportedAt) + hours * 3_600_000);

const week = (overrides: Partial<Extract<QuotaWindow, { readonly percentRemaining: number }>> = {}): QuotaWindow => ({
  id: "seven_day",
  label: "week",
  kind: "weekly",
  percentRemaining: 31,
  resetsAt: inHours(48),
  ...overrides,
});

const live = (windows: ReadonlyArray<QuotaWindow>, overrides: Partial<Extract<QuotaBlockBody, { kind: "live" }>> = {}): QuotaBlockBody => ({
  kind: "live",
  plan: "max",
  reportedAt,
  state: { status: "fresh", stale: false },
  windows: windows.map((window) => ({ ...window, source: { kind: "subquo", readAt: reportedAt } })),
  ...overrides,
});

const block = (body: QuotaBlockBody, provider: QuotaBlock["provider"] = "claude", title: string = provider): QuotaBlock => ({
  provider,
  title,
  body,
});

const width = 58;

const linesOf = (blocks: ReadonlyArray<QuotaBlock>, showReset = true) => quotaLines(blocks, width, showReset, now);

const rowText = (body: QuotaBlockBody) => linesOf([block(body)]).slice(1).map(plain);

// The verdict follows the percent left, and two spaces or more end it.
const verdictIn = (row: string): string => (row.split("%  ")[1] ?? "").split(/ {2,}/)[0] ?? "";

const verdictOf = (body: QuotaBlockBody): string => verdictIn(rowText(body)[0] ?? "");

const styleOf = (line: Line, text: string) => line.find((part) => part.text.trim().startsWith(text))?.style;

describe("a window with a subquo reading", () => {
  test.each([
    ["ahead", "ahead of pace", "warning"],
    ["on_pace", "on pace", "muted"],
    ["behind", "behind pace", "muted"],
    ["unknown", "pace unknown", "muted"],
  ] as const)("%s reads %s in %s", (status, words, tone) => {
    const body = live([week({ pace: { status } })]);
    expect(verdictOf(body)).toBe(words);
    expect(styleOf(linesOf([block(body)])[1] ?? [], words)?.tone).toBe(tone);
  });

  test("a window without pace data says nothing rather than guess, and draws no marker", () => {
    const [row = ""] = rowText(live([week()]));
    expect(verdictIn(row)).toBe("");
    expect(row).not.toContain("┃");
  });
});

describe("the rest of a quota row", () => {
  test("the marker sits at quota-axi's timeRemainingPercent, in the accent colour", () => {
    const [, row = []] = linesOf([block(live([week({ pace: { status: "ahead", timeRemainingPercent: 50 } })]))]);
    const bar = row.filter((part) => /^[━╸─┃]$/.test(part.text));
    expect(bar).toHaveLength(20);
    expect(bar.findIndex((part) => part.text === "┃")).toBe(10);
    expect(styleOf(row, "┃")).toEqual({ tone: "accent" });
  });

  test("the percent left takes quota-axi's health bands", () => {
    const tones = [98, 31, 10].map((left) => styleOf(linesOf([block(live([week({ percentRemaining: left })]))])[1] ?? [], `${left}%`)?.tone);
    expect(tones).toEqual(["success", "warning", "error"]);
  });

  test("a live window counts its reset from quota-axi's report time, as quota-axi's resetCountdown does", () => {
    expect(rowText(live([week({ resetsAt: inHours(1) })]))[0]?.trimEnd()).toEndWith(" 1h 0m");
  });

  test("a window with no reset time leaves the countdown blank, and a narrow row drops the column", () => {
    const { resetsAt: _dropped, ...noReset } = week();
    expect(rowText(live([noReset]))[0]?.trimEnd()).toEndWith("31%");
    expect(plain(linesOf([block(live([week()]))], false)[1] ?? [])).not.toContain("2d");
  });

  test("a window that is a share of another names its parent's short label, or the parent's id when it is missing", () => {
    const share: QuotaWindow = { id: "sonnet", label: "Sonnet only", kind: "model", shareOf: "seven_day" };
    expect(rowText(live([week(), share]))[1]?.trimEnd()).toStartWith("sonnet… share of week");
    expect(rowText(live([share]))[0]?.trimEnd()).toStartWith("sonnet… share of seven_day");
  });
});

describe("a block's header and its state, against the Python dash's quota_text_empty", () => {
  test("names the block in bold in its colour, with the plan in lower case unless it only repeats the provider", () => {
    const lines = linesOf([
      block(live([], { plan: "Max" }), "claude", "claude main"),
      block(live([], { plan: "OpenCode Go" }), "opencode-go"),
    ]);
    expect(lines.map(plain)).toEqual(["● claude main · max", "no windows reported", "● opencode-go", "no windows reported"]);
    expect(lines[0]?.[0]?.style).toEqual({ tone: "claude", bold: true });
  });

  test("keeps each provider's colour on its name and dot, and off every row beneath", () => {
    const providerTones = new Set(["claude", "codex", "opencodeGo"]);
    const lines = linesOf([
      block(live([week({ pace: { status: "ahead", timeRemainingPercent: 50 } })]), "claude"),
      block(live([week()]), "codex"),
      block(live([week()]), "opencode-go"),
    ]);
    const tinted = lines.map((line) => line.filter((part) => providerTones.has(part.style.tone)).map((part) => part.text));
    expect(tinted).toEqual([["● claude"], [], ["● codex"], [], ["● opencode-go"], []]);
  });

  test("paints every claude block in the one claude colour, whatever its position", () => {
    const blocks = [
      block(live([]), "claude"),
      block(live([]), "claude"),
      block(live([]), "codex"),
      block(live([]), "claude"),
      block(live([]), "opencode-go"),
    ];
    const headers = linesOf(blocks).filter((line) => plain(line).startsWith("●"));
    expect(headers.map((line) => line[0]?.style.tone)).toEqual(["claude", "claude", "codex", "claude", "opencodeGo"]);
  });

  test("a provider that is not fresh says its state, in warning when stale and in error otherwise", () => {
    const stale = linesOf([block(live([], { state: { status: "stale", stale: true, error: "token expired" } }))]);
    const auth = linesOf([block(live([], { state: { status: "auth_required", stale: false } }))]);
    expect([plain(stale[1] ?? []), plain(auth[1] ?? [])]).toEqual(["! stale: token expired", "! auth required"]);
    expect([stale[1]?.[0]?.style.tone, auth[1]?.[0]?.style.tone]).toEqual(["warning", "error"]);
  });

  test("a header wider than a 30 column panel is cut to it", () => {
    const lines = quotaLines([block(live([week()]), "claude", "claude secondary-personal-account")], 30, true, now).map(plain);
    expect(lines.map((line) => Bun.stringWidth(line) <= 30)).toEqual([true, true]);
    expect(lines[0]).toStartWith("● claude secondary");
  });
});

describe("quota row verdict widths", () => {
  test("keeps the percent and pace columns aligned when only one window has pace", () => {
    const body = live([week({ id: "five_hour", label: "session" }), week({ pace: { status: "ahead" } })]);
    const wide = linesOf([block(body)]).slice(1).map(plain);
    expect(wide.map(verdictIn)).toEqual(["", "ahead of pace"]);
    expect(wide.map((row) => row.indexOf("%"))).toEqual([32, 32]);
    expect(wide.every((row) => Bun.stringWidth(row) <= width)).toBe(true);
  });
});

describe("the edges of a quota row", () => {
  const styled = (line: Line) => line.map((part) => [part.text, part.style.tone, part.style.bold === true]);

  test("a pace status that would touch the next column is cut with one blank cell before it", () => {
    const body = live([week({ pace: { status: "ahead" } })]);
    const row = quotaLines([block(body)], 30, false, now)[1] ?? [];
    expect(plain(row)).toBe("week    ━━────  31%  ahead o… ");
    expect(styled(row).at(-2)).toEqual(["ahead o…", "warning", false]);
  });

  test("a column too narrow to hold a whole word of its verdict drops out and the bar takes its room", () => {
    const body = live([week({ pace: { status: "behind" } })]);
    const row = plain(quotaLines([block(body)], 30, true, now)[1] ?? []);
    expect(row).toBe("week    ━━━───────  31% 2d 0h");
  });

  test("a narrow row holds only spans, with no reset column", () => {
    const row = linesOf([block(live([week()]))], false)[1] ?? [];
    expect(row.map((part) => typeof part.text)).not.toContain("undefined");
    expect(lineWidth(row)).toBeLessThanOrEqual(width);
  });

  test("a share row names its label in the foreground and its caption muted, with its reset under the others", () => {
    const share: QuotaWindow = { id: "sonnet", label: "Sonnet only", kind: "model", shareOf: "seven_day", resetsAt: inHours(48) };
    const lines = linesOf([block(live([week(), share]))]).slice(1);
    expect(lines.map((line) => plain(line).indexOf("2d 0h"))).toEqual([52, 52]);
    expect(styled(lines[1] ?? []).slice(0, 2)).toEqual([
      ["sonnet… ", "foreground", false],
      [`share of week${" ".repeat(30)}`, "muted", false],
    ]);
  });

  test("an empty block's words are muted, and an unreachable quota-axi gives its reason in the error tone", () => {
    const lines = linesOf([
      block(live([])),
      block({ kind: "unreachable", reason: "ssh exited 255" }, "codex"),
    ]);
    expect(lines.filter((_, index) => index % 2 === 1).map(styled)).toEqual([
      [["no windows reported", "muted", false]],
      [["✗ unreachable: ssh exited 255", "error", false]],
    ]);
  });

  test("a plan that only spells the provider without its hyphen is hidden too", () => {
    expect(plain(linesOf([block(live([], { plan: "OpenCodeGo" }), "opencode-go")])[0] ?? [])).toBe("● opencode-go");
  });

  test("a claude block keeps the claude colour even after another provider's", () => {
    const tints = linesOf([block(live([]), "codex"), block(live([]), "claude")])
      .filter((line) => plain(line).startsWith("●"))
      .map((line) => line[0]?.style.tone);
    expect(tints).toEqual(["codex", "claude"]);
  });
});
