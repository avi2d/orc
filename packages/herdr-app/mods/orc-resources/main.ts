import { type AsyncContext, type Element, View, div } from "gpui-kit"
import { h_flex, v_flex } from "gpui-base"
import { machineLabel } from "../../src/machine-label"
import { messageMarkdown } from "../../src/message-view"
import { type ResourceReading, readingTime, resourceReading } from "../../src/resource-reading"
import { type Reading } from "../../src/orc-read"
import { novaProgress } from "../../src/nova-surfaces"
import { palette } from "../../src/nova-theme"
import { type AccountRows, type Cell, type Known, type MachinesSnapshot, type Subscriptions, type WindowRow, machineCells, machineRows, machinesSnapshot, subscriptionRows, subscriptionsSnapshot, unreadLines } from "../../src/resources"
import { refreshInBackground } from "../../src/views"

type Palette = ReturnType<typeof palette>

const everyMs = 60_000
const subscriptionReport = "subscription-overview"
const machineReport = "machine-overview"
const barWidth = 120
const notchWidth = 2

const column = (width: number, content: Element | string): Element => div().w(width).flex_none().child(content)

const header = (t: Palette, names: ReadonlyArray<readonly [string, number]>): Element =>
  h_flex().gap(16).text_color(t.muted).text_size(12).children(names.map(([name, width]) => column(width, name)))

const bar = (t: Palette, row: WindowRow): Element =>
  div().relative().w(barWidth).h(12).flex_none().flex().items_center()
    .child(novaProgress(t.mode, row.filled, { height: 6, fill: row.red ? t.ansi1 : t.done }))
    .children(row.notch === null ? [] : [
      div().absolute().top(0).left(Math.round((barWidth - notchWidth) * row.notch))
        .w(notchWidth).h_full().bg(t.foreground)
    ])

const used = (t: Palette, row: WindowRow): Element =>
  h_flex().gap(8).items_center()
    .child(bar(t, row))
    .child(div().text_color(row.red ? t.ansi1 : t.foreground).child(`${row.usedPercent}%`))

const subscriptionColumns = [["Account", 140], ["Window", 100], ["Used", 180], ["Resets", 80], ["Runs out", 80]] as const

const windowRows = (t: Palette, name: string, windows: ReadonlyArray<WindowRow>): Element =>
  v_flex().gap(4).children(windows.map((row, index) =>
    h_flex().h(22).gap(16).items_center()
      .child(column(140, index === 0 ? name : ""))
      .child(column(100, row.label))
      .child(column(180, used(t, row)))
      .child(column(80, row.resets))
      .child(column(80, div().text_color(t.ansi1).child(row.runsOut ?? "")))))

const account = (t: Palette, group: AccountRows): Element =>
  group.kind === "windows"
    ? windowRows(t, group.account, group.windows)
    : h_flex().min_h(22).gap(16).items_start().child(column(140, group.account))
      .child(div().flex_1().min_w_0().child(messageMarkdown(t, `quota-account-${group.account}`, group.reason, t.blocked)))

const failedLine = (t: Palette, id: string, reason: string, label?: string): Element =>
  v_flex().min_w_0().gap(4).text_color(t.blocked)
    .children(label === undefined ? [] : [div().child(label)])
    .child(messageMarkdown(t, id, reason, t.blocked))

const readingLine = (t: Palette, report: string): Element => div().text_color(t.muted).child(`Reading orc-dash report ${report}`)

const emptyLine = (t: Palette, message: string): Element => div().text_color(t.muted).child(message)

const subscriptions = (t: Palette, reading: Reading<Known<Subscriptions>>, now: number): Element => {
  if (reading.kind === "reading") return readingLine(t, subscriptionReport)
  if (reading.kind === "failed") return failedLine(t, "quota-error", reading.reason)
  if (reading.value.kind === "failed") return failedLine(t, "quota-error", reading.value.reason, "orc-dash read no quota:")
  const groups = subscriptionRows(reading.value.value, now)
  return v_flex().gap(4)
    .child(groups.length === 0 ? emptyLine(t, "No accounts in the quota report") : header(t, subscriptionColumns))
    .child(v_flex().gap(12).children(groups.map((group) => account(t, group))))
    .children((reading.value.value.warnings ?? []).map((reason, index) => failedLine(t, `quota-warning-${index}`, reason)))
}

const cellWidth = { cores: 60, load: 60, memory: 110, disk: 110, runs: 70 } as const

const machineColumns: ReadonlyArray<readonly [string, number]> = [["Machine", 140], ...machineCells.map(([name, key]) => [name, cellWidth[key]] as const)]

const cellText = (t: Palette, cell: Cell): Element =>
  cell.kind === "failed" ? div().text_color(t.dim).child("—") : div().text_color(cell.alert ? t.ansi1 : t.foreground).child(cell.text)

const machines = (t: Palette, reading: Reading<MachinesSnapshot>): Element => {
  if (reading.kind === "reading") return readingLine(t, machineReport)
  if (reading.kind === "failed") return failedLine(t, "machine-error", reading.reason)
  const snapshot = reading.value
  if (snapshot.machines.kind === "failed") return failedLine(t, "machine-error", snapshot.machines.reason, "orc-dash read no resources:")
  const rows = machineRows(snapshot.machines.value, snapshot.queues)
  if (rows.length === 0) return emptyLine(t, "No machines in the resource report")
  return v_flex().gap(4)
    .child(header(t, machineColumns))
    .children(rows.map((row) =>
      h_flex().h(22).gap(16).items_center()
        .child(column(140, machineLabel(row.name, t.muted)))
        .children(machineCells.map(([, key]) => column(cellWidth[key], cellText(t, row[key]))))))
    .children(unreadLines(rows).map((line, index) =>
      messageMarkdown(t, `machine-warning-${index}`, line, t.muted).pt(4)))
}

const section = <A>(t: Palette, title: string, report: ResourceReading<A>, body: Element): Element => {
  const stamp = readingTime(report)
  const error = report.reading.kind === "ok" && !report.busy ? report.reading.refreshError : undefined
  return v_flex().gap(10)
    .child(div().text_size(16).font_semibold().text_color(t.foreground).child(title))
    .children(stamp === null ? [] : [div().text_color(t.muted).text_size(12).child(stamp)])
    .children(error === undefined ? [] : [failedLine(t, `${title}-refresh-error`, error, "Refresh failed:")])
    .child(body)
}

export default class OrcResources extends View {
  subscriptions = resourceReading(subscriptionReport, subscriptionsSnapshot)
  machines = resourceReading(machineReport, machinesSnapshot)

  override init(_props: unknown, cx: AsyncContext): void {
    refreshInBackground(everyMs, cx, this.subscriptions)
    refreshInBackground(everyMs, cx, this.machines)
  }

  render(): Element {
    const t = palette()
    return v_flex().id("root").size_full().overflow_y_scroll().bg(t.background).p(24).gap(28).text_size(14).text_color(t.foreground)
      .child(section(t, "Subscriptions", this.subscriptions, subscriptions(t, this.subscriptions.reading, Date.now())))
      .child(section(t, "Machines", this.machines, machines(t, this.machines.reading)))
  }
}
