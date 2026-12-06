import { svg, type Color, type Element } from "gpui-kit"

export type NovaIcon = "bot" | "check" | "chevron-left" | "circle-alert" | "circle-check"
  | "circle-dashed" | "circle-x" | "clock" | "copy" | "down" | "external-link" | "folder" | "inbox" | "keyboard" | "message-circle" | "monitor" | "right" | "settings" | "user-round" | "x"

export const novaIcon = (name: NovaIcon, size: number, colour: Color): Element =>
  svg(`mods/orc-design-system/icons/${name}.svg`).size(size).flex_none().text_color(colour)

export const novaChevron = (open: boolean, size: number, colour: Color): Element =>
  novaIcon(open ? "down" : "right", size, colour)
