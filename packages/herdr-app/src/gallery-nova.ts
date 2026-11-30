import { div, type Context, type Element } from "gpui-kit"
import { InputState, Popup, TextareaState, h_flex, v_flex } from "gpui-base"
import { galleryFrame, type NovaSpecimen } from "./gallery-stories"
import { novaButton } from "./nova-button"
import { novaButtonGroup, novaEditor, novaField, novaInputGroup, novaRadio, novaTabs } from "./nova-controls"
import { novaKbd } from "./nova-kbd"
import { novaDropdown, novaOverlay, novaPopover, novaScrollArea, novaSidebar, novaSplit, novaTooltip } from "./nova-panes"
import { novaSelectMenu, novaSelectTrigger } from "./nova-select"
import { novaSpinner } from "./nova-spinner"
import { novaSeparator } from "./nova-separator"
import { novaAlert, novaAttachment, novaAvatarFallback, novaBadge, novaCard, novaEmpty, novaItem, novaLabel, novaProgress, novaTable, novaText } from "./nova-surfaces"
import { nova, novaColors, type NovaMode } from "./nova-tokens"

const inset = 16
const projects = ["All","Orc"] as const

export class GalleryNova {
  private open = true
  private selected: string = projects[0]
  private readonly line = InputState.new({ value: "Orc" })
  private readonly area = TextareaState.new({ value: "Check the export", rows: 2 })
  private part: NovaSpecimen | null = null

  reset(part: NovaSpecimen | null, cx: Context): void {
    this.part = part
    this.open = true
    this.selected = projects[0]
    this.line.set_value("Orc")
    this.area.set_value("Check the export")
    cx.notify()
  }

  close(): void { this.line.release(); this.area.release() }

  private readonly choose = (label: string, cx: Context): void => { this.selected = label; cx.notify() }
  private readonly toggle = (cx: Context): void => { this.open = !this.open; cx.notify() }
  readonly dismiss = (cx: Context): boolean => {
    if (!this.open || this.part === null || !["select", "popover", "dropdown-menu", "tooltip", "alert-dialog", "sheet", "drawer"].includes(this.part)) return false
    this.open = false
    cx.notify()
    return true
  }

  private specimen(mode: NovaMode): Element {
    const part = this.part
    if (part === null) throw new Error("Prepare the Nova example before rendering")
    const c = novaColors[mode]
    const open = this.open
    const body = "No runs in this project."
    const edit = (): Element => novaEditor(mode,{kind:"input",state:this.line})
    const button = (label: string): Element => novaButton(mode,"action",label,this.toggle)
    const popup = (trigger: Element, menu: Element): Element => {
      const el = Popup.new("example-popup",trigger).anchor("top_left")
      return open ? el.content(div().pt(4).child(menu)) : el
    }
    switch (part) {
      case "select": return popup(novaSelectTrigger(mode,"project",this.selected,32,144,cx => { this.open = !open; cx.notify() }),
        novaSelectMenu(mode,"projects",144,projects, v => v, v => v === this.selected,(v,cx) => {this.selected=v;this.dismiss(cx)},this.dismiss,null))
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
      case "spinner": return novaSpinner(c.foreground, 16)
      case "separator": return novaSeparator(mode)
      case "resizable": return novaSplit("split",novaText("Runs"),novaText("Details"))
      case "scroll-area": return novaScrollArea("log",96,Array.from({length:12},(_,i) => novaText(`Run ${i+1}`)))
      case "sidebar": return novaSidebar(mode,"Projects",projects,this.selected,this.choose)
      case "popover": return popup(button("Details"),novaPopover(mode,novaText(body)))
      case "dropdown-menu": return popup(button("Actions"),novaDropdown(mode,["Open","Archive"],(v,cx) => {this.selected=v;this.dismiss(cx)}))
      case "tooltip": return popup(button("Details").on_hover((hover,cx) => {this.open=hover;cx.notify()}),novaTooltip(mode,"Project details"))
      case "alert-dialog": case "sheet": case "drawer": return div().relative().size_full().child(v_flex().items_start().p(16).child(button("Details")))
        .children(this.open ? [novaOverlay(mode,part,"Project",body,this.dismiss)] : [])
    }
  }

  render(mode: NovaMode): Element {
    const c = novaColors[mode]
    const edge = this.part === "alert-dialog" || this.part === "sheet" || this.part === "drawer"
    const frame = v_flex().relative().w(galleryFrame.width).h(galleryFrame.height).bg(c.background).text_color(c.foreground)
      .font_family(nova.font.sans).font_weight(nova.weight.normal).text_size(16).line_height("24px")
    const block = this.specimen(mode)
    return frame.child(edge ? block : v_flex().items_start().p(inset).w_full().child(block))
  }
}
