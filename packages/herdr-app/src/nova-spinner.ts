import { div, type Color, type Element } from "gpui-kit"

const dots = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

export const novaSpinner = (colour: Color, size: number, animate = true): Element => {
  const glyph = div().text_size(12).text_color(colour).child(dots[0])
  return div().size(size).flex_none().flex().items_center().justify_center().child(animate ? glyph.frames(dots, 250) : glyph)
}
