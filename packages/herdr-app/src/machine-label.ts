import { div, type Color, type Element } from "gpui-kit"
import { h_flex } from "gpui-base"
import type { MachineText } from "./machine-text"
import { novaIcon } from "./nova-icon"
import { novaText } from "./nova-surfaces"

export const machineLabel = (name: string, colour: Color, size = 16, label = novaText(name, "sm", "medium")): Element =>
  h_flex().min_w_0().gap(6).items_center()
    .child(novaIcon("monitor", size, colour))
    .child(label.min_w_0().truncate().tooltip(name))

export const placedText = (text: MachineText | string, colour: Color): Element => typeof text === "string"
  ? div().child(text)
  : h_flex().min_w_0().items_center().gap(4)
    .child(div().child(text.prefix))
    .child(machineLabel(text.machine, colour, 14, div().child(text.machine + text.suffix)))
