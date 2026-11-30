import type { Color } from "gpui-kit"
import { theme } from "herdr"
import { type Palette, resolvePalette } from "./palette-values"

const linkColors = {
  dark: { link: "#74ade8", linkHover: "#a8d1ff", linkFocusForeground: "#0d1117" },
  light: { link: "#00458f", linkHover: "#002f66", linkFocusForeground: "#ffffff" }
} as const satisfies Record<"dark" | "light", Record<"link" | "linkHover" | "linkFocusForeground", Color>>

export type LinkPalette = (typeof linkColors)["dark" | "light"]

const channel = (color: string, at: number): number => {
  const value = Number.parseInt(color.slice(at, at + 2), 16) / 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

const luminance = (color: string): number => 0.2126 * channel(color, 1) + 0.7152 * channel(color, 3) + 0.0722 * channel(color, 5)

export const colorMode = (background: Color): "light" | "dark" => luminance(background) > 0.179 ? "light" : "dark"

const contrast = (first: number, second: number): number =>
  (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)

const isRgb = (value: string | undefined): value is string => value !== undefined && /^#[0-9a-f]{6}$/i.test(value)

const weakestContrast = (colors: LinkPalette, background: number): number =>
  Math.min(contrast(luminance(colors.link), background), contrast(luminance(colors.linkHover), background))

export const linksOn = (background: string | undefined): LinkPalette => {
  if (!isRgb(background)) return linkColors.dark
  const surface = luminance(background)
  return weakestContrast(linkColors.light, surface) > weakestContrast(linkColors.dark, surface) ? linkColors.light : linkColors.dark
}

export const linkPalette = (surface: "theme" | "card"): LinkPalette =>
  linksOn(theme()[surface === "theme" ? "background" : "raised"])

export const palette = (): Palette => resolvePalette(theme())
