import { type AsyncContext, type Color, type Context, type Element, type FocusHandle, View, div } from "gpui-kit"
import { InputState, h_flex, v_flex } from "gpui-base"
import { run, themes } from "herdr"
import { monospace } from "../../src/fonts"
import { GalleryExample } from "../../src/gallery-example"
import { type GalleryComponent, findGalleryComponents, galleryComponents } from "../../src/gallery-selection"
import { galleryReference, referenceSlug } from "../../src/gallery-reference"
import { type GalleryStory, galleryControlHeights, galleryFrame, isNovaSpecimen } from "../../src/gallery-stories"
import { button, field, tab, watchFieldFocus } from "../../src/nova-orc"
import { nova, novaColors } from "../../src/nova-tokens"
import { type Palette, novaStatusColors, resolvePalette } from "../../src/nova-theme-values"
import { type LinkPalette, linkPalette, linksOn, palette } from "../../src/nova-theme"

const pages = ["Examples", "Colours", "Type and spacing"] as const
type Page = typeof pages[number]

const presets = ["graphite", "paper"] as const
type Preset = typeof presets[number]
type Preview = "active" | Preset
type Shown = { readonly colours: Palette; readonly links: LinkPalette }

const previewLabels = { active: "Active theme", graphite: "Graphite", paper: "Paper" } as const satisfies Record<Preview, string>

const heading = (words: string): Element => div().font_semibold().text_size(15).whitespace_normal().child(words)

const muted = (t: Palette, words: string): Element => div().text_size(12).text_color(t.muted).whitespace_normal().child(words)

const previewWidth = 320

const widths = [
  { id: "gallery-width-full", label: `${galleryFrame.width} px preview`, narrow: false },
  { id: "gallery-narrow", label: `${previewWidth} px preview`, narrow: true }
] as const

const leaveGallery = (): void => {
  run("layout.switch", { name: "orc" })
}

const catalogEntry = (t: Palette, page: GalleryComponent, chosen: boolean, choose: (cx: Context) => void): Element =>
  tab(t, `choose-${page.component}`, page.label, chosen, choose).w_full().justify_start()

const swatchSet = (t: Palette, label: string, values: ReadonlyArray<readonly [string, Color]>): Element =>
  v_flex().gap(8).child(heading(label)).child(h_flex().flex_wrap().gap(8).children(values.map(([name, value]) =>
    v_flex().w(134).gap(4).p(8).rounded(8).border(1).border_color(t.border)
      .child(div().h(28).rounded(4).bg(value).border(1).border_color(t.border))
      .child(div().text_size(12).whitespace_normal().child(name))
      .child(div().text_size(12).font_family(monospace()).text_color(t.muted).child(value)))))

const colours = (t: Palette, links: LinkPalette): Element =>
  v_flex().gap(16)
    .child(muted(t, "Translucent swatches are drawn over the example surface."))
    .child(swatchSet(t, "Nova colours", Object.entries(novaColors[t.mode])))
    .child(swatchSet(t, "Orc status colours", Object.entries(novaStatusColors[t.mode])))
    .child(swatchSet(t, "Links on this theme", Object.entries(links)))

type ControlHeight = typeof galleryControlHeights[number]

const typeAndSpacing = (t: Palette, pressedHeight: ControlHeight | null, press: (height: ControlHeight, cx: Context) => void): Element =>
  v_flex().gap(12)
    .child(heading("Typography"))
    .child(div().text_size(nova.size.sm).child(`${nova.size.sm} px · Standard controls`))
    .child(div().text_size(13).child("13 px · Orc body text"))
    .child(div().text_size(nova.size.xs).child(`${nova.size.xs} px · Metadata and compact controls`))
    .child(div().text_size(12).font_family(monospace()).child(`12 px · Tool output · ${monospace()}`))
    .child(heading("Control heights"))
    .child(muted(t, "Nova uses a 4 px spacing unit. Orc uses these two control heights."))
    .children(galleryControlHeights.map((height) => h_flex().gap(8).items_center()
      .child(button(t, `control-height-${height}`, `${height} px`, "primary", height,
        (cx) => press(height, cx)))))
    .children(pressedHeight === null ? [] : [muted(t, `${pressedHeight} px example button pressed.`)])

export default class OrcDesignSystem extends View {
  private page: Page = "Examples"
  private preview: Preview = "active"
  private narrow = false
  private story: string | null = null
  private pressedHeight: ControlHeight | null = null
  private component: GalleryComponent = galleryComponents[0]
  private readonly search = InputState.new({ placeholder: "Find a component" })
  private readonly fixtures = new Map<string, GalleryExample>()
  private readonly presetThemes = new Map<Preset, Shown>()
  private focusHandle: FocusHandle | null = null

  override init(_props: unknown, cx: AsyncContext): void {
    this.focusHandle = cx.focus_handle()
    this.focusHandle.focus()
    const available = themes()
    for (const name of presets) {
      const preset = available.find((value) => value.name === name)
      if (preset !== undefined) this.presetThemes.set(name, { colours: resolvePalette(preset.colors), links: linksOn(preset.colors["background"]) })
    }
    watchFieldFocus(this.search)
    this.search.on("change", (_event, changed) => changed.notify())
    this.prepare(this.component, cx)
  }

  override close(_cx: AsyncContext): void {
    this.search.release()
    for (const fixture of this.fixtures.values()) fixture.close()
    this.fixtures.clear()
    this.focusHandle?.release()
  }

  private prepare(page: GalleryComponent, cx: Context): void {
    for (const story of page.stories) {
      if (this.fixtures.has(story.id)) continue
      const fixture = new GalleryExample()
      fixture.reset(story, cx)
      fixture.input.on("submit", (_event, submitted) => {
        if (this.page === "Examples" && page === this.component) fixture.submit(story, submitted)
      })
      this.fixtures.set(story.id, fixture)
    }
  }

  private dismissSelect(cx: Context): boolean {
    for (const story of this.component.stories) {
      if (this.story !== null && story.id !== this.story) continue
      if (this.fixtures.get(story.id)?.dismissSelect(cx) === true) return true
    }
    return false
  }

  private toolbar(t: Palette): Element {
    const previews: ReadonlyArray<Preview> = ["active", ...this.presetThemes.keys()]
    return v_flex().flex_none().gap(8).px(12).py(8).bg(t.chrome).border_b(1).border_color(t.border)
      .child(h_flex().gap(16).flex_wrap()
        .child(h_flex().gap(4).children(pages.map((page, index) =>
          tab(t, `gallery-page-${index}`, page, this.page === page, (cx) => { this.page = page; cx.notify() }))))
        .child(h_flex().gap(4).children(previews.map((preview) =>
          tab(t, `gallery-theme-${preview}`, previewLabels[preview], this.preview === preview,
            (cx) => { this.preview = preview; cx.notify() })))))
      .children(this.preview === "active" ? [] : [muted(t, "The preview changes Orc colours only. Native inputs still use the active Herdr theme.")])
  }

  private catalog(t: Palette): Element {
    const matches = findGalleryComponents(this.search.value())
    return v_flex().id("gallery-sidebar").w(240).flex_none().h_full().min_h_0().gap(8).p(10).bg(t.chrome).border_r(1).border_color(t.border)
      .child(h_flex().h(32).flex_none().child(field(t, this.search, 32)))
      .child(v_flex().id("gallery-catalog").flex_1().min_h_0().overflow_y_scrollbar().gap(2)
        .children(matches.length === 0 ? [muted(t, "No components match your search.")] : matches.map((page) =>
          catalogEntry(t, page, page === this.component, (cx) => {
            if (page === this.component) return
            this.dismissSelect(cx)
            this.prepare(page, cx)
            this.story = null
            this.component = page
            cx.notify()
          }))))
  }

  private specimen(t: Palette, links: LinkPalette, story: GalleryStory, fixture: GalleryExample, referenced: boolean): Element {
    const exactFrame = story.component === "conversation" && isNovaSpecimen(story.specimen)
    const frame = v_flex().id(`specimen-${story.id}`).items_start().bg(t.surface).overflow_x_scrollbar()
    const sample = exactFrame ? frame : frame.p(12).gap(8).rounded(nova.radius.md).border(nova.border).border_color(t.border)
    sample.child(fixture.render(t, links, story))
    return v_flex().gap(6).flex_none().min_w_0()
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().min_w_0().child(heading(story.label)).child(muted(t, story.id)))
        .child(button(t, `reset-${story.id}`, "Reset example", "ghost", 24, (cx) => fixture.reset(story, cx))))
      .child(h_flex().id(`compare-${story.id}`).w_full().gap(12).items_start().overflow_x_scrollbar()
        .child(v_flex().w(this.narrow ? previewWidth : galleryFrame.width).flex_none().gap(6)
          .child(muted(t, "Orc"))
          .child(sample.w_full()))
        .children(referenced ? [galleryReference(t, story)] : []))
      .children(fixture.receipt === null ? [] : [muted(t, fixture.receipt)])
  }

  private examples(t: Palette, links: LinkPalette): Element {
    return v_flex().id("gallery-example").flex_1().min_w_0().h_full().min_h_0().overflow_y_scrollbar().p(12).gap(16)
      .child(heading(this.component.label))
      .child(h_flex().gap(4).flex_wrap().children(widths.map((width) =>
        tab(t, width.id, width.label, this.narrow === width.narrow, (cx) => { this.narrow = width.narrow; cx.notify() }))))
      .children(this.component.stories.length < 2 ? [] : [
        h_flex().gap(4).flex_wrap()
          .child(tab(t, "gallery-case-all", "All examples", this.story === null, cx => {
            this.dismissSelect(cx)
            this.story = null
            cx.notify()
          }))
          .children(this.component.stories.map(entry =>
            tab(t, `gallery-case-${entry.id}`, entry.label, entry.id === this.story, cx => {
              this.dismissSelect(cx)
              this.story = entry.id
              cx.notify()
            })))
      ])
      .children(this.component.stories.filter(entry => this.story === null || entry.id === this.story).flatMap((story, index, shown) => {
        const fixture = this.fixtures.get(story.id)
        const referenced = shown.findIndex(entry => referenceSlug(entry) === referenceSlug(story)) === index
        return fixture === undefined ? [] : [this.specimen(t, links, story, fixture, referenced)]
      }))
  }

  render(): Element {
    const preset = this.preview === "active" ? undefined : this.presetThemes.get(this.preview)
    const t = preset?.colours ?? palette()
    const links = preset?.links ?? linkPalette("theme")
    const content = this.page === "Examples"
      ? h_flex().flex_1().min_h_0().min_w_0().items_start().child(this.catalog(t)).child(this.examples(t, links))
      : v_flex().id("gallery-reference").flex_1().min_h_0().overflow_y_scrollbar().p(12)
        .child(this.page === "Colours" ? colours(t, links) : typeAndSpacing(t, this.pressedHeight, (height, cx) => {
          this.pressedHeight = height
          cx.notify()
        }))
    const root = v_flex().id("orc-design-system").size_full().overflow_hidden().bg(t.surface).text_color(t.foreground).text_size(13)
    const focused = this.focusHandle === null ? root : root.track_focus(this.focusHandle)
    return focused
      .on_key_down((event, cx) => {
        if (event.key !== "escape") return
        if (this.page !== "Examples" || !this.dismissSelect(cx)) leaveGallery()
        cx.stop_propagation()
      })
      .child(h_flex().flex_none().gap(8).px(12).py(10).items_center().bg(t.chrome)
        .child(v_flex().flex_1().min_w_0().gap(2)
          .child(heading("Orc Design System"))
          .child(muted(t, "Examples use sample data. No Orc task can change here.")))
        .child(button(t, "gallery-back", "Back to Orc", "secondary", 24, leaveGallery)))
      .child(this.toolbar(t))
      .child(content)
  }
}
