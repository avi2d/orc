import type { Color } from "gpui-kit"
import { theme } from "herdr"
import { luminance, resolvePalette, type Palette } from "./nova-theme-values"

const linkColors = {
  dark: { link: "#74ade8", linkHover: "#a8d1ff", linkFocusForeground: "#0d1117" },
  light: { link: "#00458f", linkHover: "#002f66", linkFocusForeground: "#ffffff" }
} as const satisfies Record<"dark" | "light", Record<"link" | "linkHover" | "linkFocusForeground", Color>>

export type LinkPalette = (typeof linkColors)["dark" | "light"]

const contrast = (first: number, second: number): number =>
  (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)

const weakestContrast = (colors: LinkPalette, background: number): number =>
  Math.min(contrast(luminance(colors.link), background), contrast(luminance(colors.linkHover), background))

export const linksOn = (background: string | undefined): LinkPalette => {
  if (background === undefined || !/^#[0-9a-f]{6}$/i.test(background)) return linkColors.dark
  const surface = luminance(background)
  return weakestContrast(linkColors.light, surface) > weakestContrast(linkColors.dark, surface) ? linkColors.light : linkColors.dark
}

export const palette = (): Palette => resolvePalette(theme())

export const linkPalette = (surface: "theme" | "card"): LinkPalette => {
  const t = palette()
  return linksOn(surface === "theme" ? t.background : t.raised)
}
