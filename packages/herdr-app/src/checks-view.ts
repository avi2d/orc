import { type Context, type Element, div } from "gpui-kit"
import { type ScrollHandle, h_flex, v_flex } from "gpui-base"
import { novaDisclosureInset, novaDisclosureStill, novaDisclosureTrigger } from "./nova-controls"
import { novaCodeWell, novaItemRow } from "./nova-surfaces"
import { linkedCardText, linkedText } from "./links-view"
import { type CheckFailure, type CheckSummary, type ChecksSummary, checkTime } from "./checks"
import { type CheckState, alert, card, checkIcon, markWidth } from "./nova-orc"
import type { Reading } from "./orc-read"
import type { palette } from "./nova-theme"

type Palette = ReturnType<typeof palette>

const rowPad = 4
const rowGap = 8
const detailIndent = novaDisclosureInset + rowPad + markWidth + rowGap

export interface ChecksShown {
  readonly of: string
  readonly flipped: ReadonlySet<string>
  readonly flip: (key: string, cx: Context) => void
}

const block = (t: Palette, id: string, lines: ReadonlyArray<string>): Element =>
  novaCodeWell(t.mode)
    .children(lines.map((line, index) => linkedText(`${id}-${index}`, line === "" ? " " : line)))

const counts = (passCount: number | null, failCount: number | null): string =>
  [passCount === null ? null : `${passCount.toString()} pass`, failCount === null ? null : `${failCount.toString()} fail`].filter((part) => part !== null).join(" · ")

const failureView = (t: Palette, id: string, failure: CheckFailure): Element => {
  if (failure.kind === "tail") {
    return v_flex().ml(detailIndent).my(4).gap(4)
      .child(div().text_size(12).text_color(t.muted).child("Last lines before the exit"))
      .child(block(t, id, failure.lines))
  }
  const tally = counts(failure.passCount, failure.failCount)
  return v_flex().ml(detailIndent).my(4).gap(8)
    .children(failure.failed.map((test, index) => v_flex().gap(4)
      .child(h_flex().gap(rowGap).items_center().child(checkIcon(t, "failed"))
        .child(linkedCardText(`${id}-test-name-${index}`, test.name).min_w_0().whitespace_normal()))
      .children(test.error.length === 0 ? [] : [block(t, `${id}-test-error-${index}`, test.error)])))
    .children(tally === "" ? [] : [div().text_size(12).text_color(t.muted).child(tally)])
}

const checkState = (check: CheckSummary): CheckState => {
  switch (check.outcome.kind) {
    case "passed": return "passed"
    case "running": return "running"
    case "failed":
    case "interrupted":
      return "failed"
  }
}

const checkView = (t: Palette, check: CheckSummary, shown: ChecksShown): Element => {
  const outcome = check.outcome
  const key = `${shown.of}/${check.name}`
  const open = (outcome.kind === "failed" || outcome.kind === "interrupted") && !shown.flipped.has(key)
  const label = outcome.kind === "running" ? "Running" : outcome.kind === "interrupted" ? "Interrupted" : checkTime(check.seconds)
  const id = `check-${check.name}`
  const row = novaItemRow(t.mode, false, false).h(24).gap(rowGap).px(rowPad)
    .child(checkIcon(t, checkState(check)))
    .child(div().flex_1().min_w(0).truncate().child(check.name))
    .child(div().flex_shrink_0().text_color(t.muted).child(label))
  if (outcome.kind !== "failed" && outcome.kind !== "interrupted") {
    return novaDisclosureStill(row.id(id))
  }
  const toggle = novaDisclosureTrigger(t.mode, id, `${check.name}, ${outcome.kind}`, row, open, cx => shown.flip(key, cx)).w_full()
  return open ? v_flex().child(toggle).child(failureView(t, key, outcome.failure)) : toggle
}

export const checksView = (t: Palette, reading: Reading<ChecksSummary>, shown: ChecksShown, scroll: ScrollHandle, unbounded: () => Element): Element => {
  const note = (id: string, shownAlert: Parameters<typeof alert>[2]): Element => v_flex().p(20).child(alert(t, id, shownAlert))
  if (reading.kind === "reading") return note("checks-reading", { tone: "info", title: "Reading the step's output" })
  if (reading.kind === "failed") return note("checks-failed", { tone: "error", title: "Could not read the checks", body: reading.reason })
  const checks = reading.value
  if (checks === null) return unbounded()
  if (checks.length === 0) return note("checks-none", { tone: "neutral", title: "No checks recorded" })
  return v_flex().id("checks").size_full().overflow_y_scrollbar().track_scroll(scroll).px(20).pb(20).text_size(13).text_color(t.foreground)
    .child(card(t).p(8).gap(2).children(checks.map((check) => checkView(t, check, shown))))
}
