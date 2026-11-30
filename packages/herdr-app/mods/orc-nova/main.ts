import { View, div, type Context, type Element } from "gpui-kit"
import { Button, InputState, Popup, TextareaState, h_flex, v_flex } from "gpui-base"
import { props } from "herdr"
import { GalleryConversation } from "../../src/gallery-conversation"
import { resolvePalette } from "../../src/palette-values"
import { novaButton } from "../../src/nova-button"
import { novaButtonGroup, novaEditor, novaField, novaInputGroup, novaRadio, novaTabs } from "../../src/nova-controls"
import { novaKbd } from "../../src/nova-kbd"
import { novaDropdown, novaOverlay, novaPopover, novaScrollArea, novaSidebar, novaSplit, novaTooltip } from "../../src/nova-panes"
import { novaSelectMenu, novaSelectTrigger } from "../../src/nova-select"
import { novaSpinner } from "../../src/nova-spinner"
import { novaSeparator } from "../../src/nova-separator"
import { novaAlert, novaAttachment, novaAvatarFallback, novaBadge, novaCard, novaEmpty, novaItem, novaLabel, novaProgress, novaTable, novaText } from "../../src/nova-surfaces"
import { nova, novaColors, type NovaMode } from "../../src/nova-tokens"

const parts = ["select","button","button-group","kbd","separator","badge","avatar","progress","label","input","textarea","input-group","field","radio-group","tabs","card","alert","empty","item","table","attachment","typography","spinner","scroll-area","resizable","sidebar","popover","tooltip","dropdown-menu","alert-dialog","sheet","drawer","trace","questionnaire","message","code-block","collapsible"] as const
type Part = typeof parts[number]
const sizes = { frameWidth: 480, frameHeight: 360, inset: 16 }
const isPart = (s: unknown): s is Part => parts.some(part => part === s)
const projects = ["All","Orc"] as const

export default class NovaCatalog extends View {
  private mode: NovaMode = "dark"
  private part: Part = "select"
  private capture = false
  private open = true
  private selected: string = projects[0]
  private readonly line = InputState.new({ value: "Orc" })
  private readonly area = TextareaState.new({ value: "Check the export", rows: 2 })
  private readonly conversation = new GalleryConversation()

  override init(): void {
    const p: unknown = props()
    if (typeof p !== "object" || p === null) return
    if ("part" in p && isPart(p.part)) this.part = p.part
    if ("mode" in p && p.mode === "light") this.mode = "light"
    this.capture = "capture" in p && p.capture === true
  }

  override close(): void { this.line.release(); this.area.release() }

  private readonly choose = (label: string, cx: Context): void => { this.selected = label; cx.notify() }
  private readonly toggle = (cx: Context): void => { this.open = !this.open; cx.notify() }
  private readonly dismiss = (cx: Context): void => { this.open = false; cx.notify() }

  private specimen(): Element {
    const mode = this.mode, c = novaColors[mode]
    const body = "No runs in this project."
    const edit = (): Element => novaEditor(mode,{kind:"input",state:this.line})
    const button = (label: string): Element => novaButton(mode,"action",label,this.toggle)
    const popup = (trigger: Element, menu: Element): Element => {
      const el = Popup.new("example-popup",trigger).anchor("top_left")
      return this.open ? el.content(div().pt(4).child(menu)) : el
    }
    switch (this.part) {
      case "select": return popup(novaSelectTrigger(mode,"project",this.selected,32,144,this.toggle),
        novaSelectMenu(mode,"projects",144,projects, v => v, v => v === this.selected,(v,cx) => {this.selected=v;this.dismiss(cx)},this.dismiss))
      case "button": return button(this.open ? "Run example" : "Run again")
      case "kbd": return novaKbd(mode,"K")
      case "badge": return novaBadge(mode,"Running")
      case "avatar": return novaAvatarFallback(mode,"OR")
      case "progress": return novaProgress(mode,0.625)
      case "label": return novaLabel("Project")
      case "input": return edit()
      case "textarea": return novaEditor(mode,{kind:"textarea",state:this.area})
      case "input-group": return novaInputGroup(mode,this.line,"Project")
      case "field": return novaField(novaLabel("Project").line_height("19.25px"),edit())
      case "button-group": return novaButtonGroup(mode,projects.map(label => ({label,press:cx => this.choose(label,cx)})))
      case "tabs": return v_flex().items_start().gap(8).child(novaTabs(mode,projects,this.selected,this.choose)).child(novaText(this.selected))
      case "radio-group": return v_flex().gap(8).children(projects.map(label => h_flex().gap(8).items_center()
        .child(novaRadio(mode,label,label,this.selected === label,cx => this.choose(label,cx))).child(novaLabel(label))))
      case "card": return novaCard(mode,"Project",body)
      case "alert": return novaAlert(mode,"Project",body)
      case "empty": return novaEmpty(mode,"Project",body)
      case "item": return novaItem(mode,"Project",body)
      case "attachment": return novaAttachment(mode,"accounts.csv","Export")
      case "table": return novaTable(mode,["Project","Runs"],[["Orc","2"]])
      case "typography": return novaText("Check the export","base").line_height("28px")
      case "spinner": return novaSpinner(c.foreground, 16, !this.capture)
      case "separator": return novaSeparator(mode)
      case "resizable": return novaSplit("split",novaText("Runs"),novaText("Details"))
      case "scroll-area": return novaScrollArea("log",96,Array.from({length:12},(_,i) => novaText(`Run ${i+1}`)))
      case "sidebar": return novaSidebar(mode,"Projects",projects,this.selected,this.choose)
      case "popover": return popup(button("Details"),novaPopover(mode,novaText(body)))
      case "dropdown-menu": return popup(button("Actions"),novaDropdown(mode,["Open","Archive"],(v,cx) => {this.selected=v;this.dismiss(cx)}))
      case "tooltip": return popup(button("Details").on_hover((hover,cx) => {this.open=hover;cx.notify()}),novaTooltip(mode,"Project details"))
      case "alert-dialog": case "sheet": case "drawer": return div().relative().size_full().child(v_flex().items_start().p(16).child(button("Details")))
        .children(this.open ? [novaOverlay(mode,this.part,"Project",body,this.dismiss)] : [])
      case "trace": case "questionnaire": case "code-block": case "message": case "collapsible": {
        const palette = resolvePalette({background:c.background,surface:c.background,raised:c.muted,muted:c["muted-foreground"],
          hover:c.accent,border:c.input,solid:c.primary,solid_foreground:c["primary-foreground"],foreground:c.foreground})
        return this.conversation.specimen(palette,"story",this.part === "code-block" ? "codeBlock" : this.part)
      }
    }
  }

  render(): Element {
    const c = novaColors[this.mode]
    const edge = ["alert-dialog","sheet","drawer"].includes(this.part)
    const frame = v_flex().relative().w(sizes.frameWidth).h(sizes.frameHeight).bg(c.background).text_color(c.foreground)
      .font_family(nova.font.sans).font_weight(nova.weight.normal).text_size(16).line_height("24px")
    const block = this.specimen()
    frame.child(edge ? block : v_flex().items_start().p(sizes.inset).w_full().child(block))
    if (this.capture) return div().size_full().bg("#ff00ff").child(frame)
    return h_flex().size_full().bg(c.background).text_color(c.foreground)
      .child(v_flex().w(180).id("catalog-nav").overflow_y_scrollbar()
        .child(novaButton(this.mode,"theme",this.mode === "light" ? "Dark mode" : "Light mode",cx => {this.mode=this.mode==="light"?"dark":"light";cx.notify()}))
        .children(parts.map(part => Button.new(`nav-${part}`).px(8).py(4).justify_start().child(part)
          .on_click((_e,cx) => {this.part=part;this.open=true;this.selected=projects[0];cx.notify()}))))
      .child(frame)
  }
}
