import { type AsyncContext, type Context, type Element, View, div } from "gpui-kit"
import { Scrollbar, h_flex, v_flex, v_virtual_list } from "gpui-base"
import { shared } from "herdr"
import { monospace } from "../../src/fonts"
import { type ChangedFile, type DiffRow, type RunChanges, changeTotals, changesKey, diffRows, runChanges } from "../../src/changes"
import { readDiff } from "../../src/changes-read"
import { changesTree, type ChangeNode } from "../../src/changes-tree"
import { novaIcon } from "../../src/nova-icon"
import type { Reading } from "../../src/orc-read"
import { novaDivider, novaItemRow } from "../../src/nova-surfaces"
import { palette } from "../../src/nova-theme"

type Palette = ReturnType<typeof palette>

interface Diff {
  readonly of: string
  readonly reading: Reading<ReadonlyArray<DiffRow>>
  readonly width: number
}

const everyMs = 1000
const rowHeight = 20
const treeRowHeight = 28
const treeIndent = 16
const glyphWidth = 7

const heldChanges = (): Reading<RunChanges | null> => {
  const value = shared(changesKey)
  if (value === null || value === undefined) return { kind: "ok", value: null }
  const held = runChanges(value, changesKey)
  return held.kind === "ok" ? { kind: "ok", value: held.value } : { kind: "failed", reason: held.reason }
}

const diffKey = (changes: RunChanges, file: ChangedFile): string =>
  [changes.worktree, changes.base, changes.branch, JSON.stringify(file)].join("\n")

export default class OrcChanges extends View {
  openPath: string | null = null
  diff: Diff | null = null
  busy = false

  override init(_props: unknown, cx: AsyncContext): void {
    this.follow(cx)
    cx.timer.every(everyMs, (tick) => this.follow(tick))
  }

  openFile(changes: RunChanges): ChangedFile | null {
    return changes.files.find((file) => file.path === this.openPath) ?? changes.files.at(0) ?? null
  }

  follow(cx: Context): void {
    const held = heldChanges()
    const changes = held.kind === "ok" ? held.value : null
    const file = changes === null ? null : this.openFile(changes)
    if (changes === null || file === null) {
      this.diff = null
      return
    }
    const of = diffKey(changes, file)
    if (this.busy || this.diff?.of === of) return
    this.busy = true
    cx.spawn((task) => readDiff(changes, file.path).then((reading) => {
      this.busy = false
      if (reading.kind !== "ok") {
        this.diff = { of, reading, width: 0 }
      } else {
        const rows = diffRows(reading.value)
        let longest = 0
        for (const row of rows) {
          if (row.text.length > longest) longest = row.text.length
        }
        this.diff = { of, reading: { kind: "ok", value: rows }, width: (longest + 2) * glyphWidth }
      }
      task.notify()
      const heldNow = heldChanges()
      const changesNow = heldNow.kind === "ok" ? heldNow.value : null
      const fileNow = changesNow === null ? null : this.openFile(changesNow)
      if (fileNow !== null && changesNow !== null && diffKey(changesNow, fileNow) !== of) this.follow(task)
    }))
  }

  pick(cx: Context, path: string): void {
    this.openPath = path
    this.follow(cx)
    cx.notify()
  }

  render(): Element {
    const t = palette()
    const held = heldChanges()
    const column = novaDivider(t.mode, v_flex().id("root").size_full().min_h_0().bg(t.background).text_size(13).text_color(t.foreground), "left")
    if (held.kind !== "ok") {
      return column.child(div().p(12).text_color(t.blocked).child(held.kind === "failed" ? `The run's changes cannot be read: ${held.reason}` : "Reading the run's changes"))
    }
    const changes = held.value
    if (changes === null) {
      return column.child(div().p(12).text_color(t.muted).child("This run changed no file"))
    }
    const open = this.openFile(changes)
    const totals = changeTotals(changes.files)
    const rows = this.treeRows(t, changesTree(changes.files), open?.path ?? null, 0)
    return column
      .child(novaDivider(t.mode, h_flex().h(44).flex_shrink_0().px(12).gap(8).items_center(), "bottom")
        .child(div().text_size(15).font_semibold().child("Changes"))
        .child(div().text_size(12).text_color(t.dim).child(changes.files.length === 1 ? "1 file" : `${changes.files.length.toString()} files`))
        .child(div().flex_1())
        .child(div().text_size(12).text_color(t.ansi2).child(`+${totals.added.toString()}`))
        .child(div().text_size(12).text_color(t.ansi1).child(`−${totals.deleted.toString()}`)))
      .child(novaDivider(t.mode, v_flex().id("files").flex_shrink_0().h(Math.min(rows.length, 10) * treeRowHeight + 12)
        .max_h("50%").overflow_y_scrollbar().p(6), "bottom").children(rows))
      .child(this.diffPane(t, open === null ? null : diffKey(changes, open)))
  }

  treeRows(t: Palette, nodes: ReadonlyArray<ChangeNode>, selectedPath: string | null, depth: number): Element[] {
    const left = 8 + depth * treeIndent
    return nodes.flatMap((node) => {
      if (node.kind === "file") return [this.fileRow(t, node.file, node.name, node.file.path === selectedPath, left)]
      const folder = h_flex().id(`folder-${node.path}`).h(treeRowHeight).flex_shrink_0().pl(left).pr(8).gap(6).items_center()
        .child(novaIcon("folder", 14, t.dim))
        .child(div().min_w_0().truncate().font_semibold().text_color(t.dim).tooltip(node.path).child(node.name))
      return [folder, ...this.treeRows(t, node.children, selectedPath, depth + 1)]
    })
  }

  fileRow(t: Palette, file: ChangedFile, name: string, selected: boolean, left: number): Element {
    const counts = file.change.kind === "binary"
      ? [div().flex_shrink_0().text_size(12).text_color(t.dim).child("binary")]
      : [
        div().flex_shrink_0().text_size(12).text_color(t.ansi2).child(`+${file.change.added.toString()}`),
        div().flex_shrink_0().text_size(12).text_color(t.ansi1).child(`−${file.change.deleted.toString()}`)
      ]
    return novaItemRow(t.mode, selected).id(`file-${file.path}`).h(treeRowHeight).flex_shrink_0().pl(left).pr(8).gap(8)
      .on_click((_event, cx) => this.pick(cx, file.path))
      .child(div().flex_1().min_w_0().truncate().tooltip(file.path).child(name))
      .children(counts)
  }

  diffPane(t: Palette, of: string | null): Element {
    const current = this.diff !== null && this.diff.of === of ? this.diff : null
    const reading: Reading<ReadonlyArray<DiffRow>> = current?.reading ?? { kind: "reading" }
    const note = (text: string, failed: boolean): Element => div().p(12).text_color(failed ? t.blocked : t.muted).child(text)
    if (reading.kind === "reading") return note("Reading the file's diff", false)
    if (reading.kind === "failed") return note(reading.reason, true)
    const rows = reading.value
    if (rows.length === 0) return note("This file has no text diff", false)
    const width = current?.width ?? 0
    return div().flex_1().min_h_0().relative().font_family(monospace()).text_size(12)
      .child(div().id("diff-x").size_full().overflow_x_scrollbar()
        .child(div().w_full().min_w(width).h_full()
          .child(v_virtual_list("diff", rows.length, rowHeight, (index) => index.toString(),
            (range) => rows.slice(range.start, range.end).map((row) => this.diffRow(t, row))).size_full())))
      .child(Scrollbar.vertical("diff").viewport_from_layout().absolute().inset_0())
  }

  diffRow(t: Palette, row: DiffRow): Element {
    const line = div().w_full().h(rowHeight).flex_none().px(12).truncate()
    switch (row.kind) {
      case "hunk":
        return line.bg(t.fill).text_color(t.dim).child(row.text)
      case "added":
        return line.bg(`${t.ansi2}18`).child(row.text)
      case "deleted":
        return line.bg(`${t.ansi1}18`).child(row.text)
      case "context":
        return line.child(row.text === "" ? " " : row.text)
    }
  }
}
