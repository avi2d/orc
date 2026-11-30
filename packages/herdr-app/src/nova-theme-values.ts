import type { Color } from "gpui-kit"
import { novaColors, type NovaMode } from "./nova-tokens"

export const luminance = (color: string): number => {
  const channel = (at: number): number => {
    const value = Number.parseInt(color.slice(at, at + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

const colorMode = (background: string | undefined): NovaMode =>
  background !== undefined && /^#[0-9a-f]{6}$/i.test(background) && luminance(background) > 0.179 ? "light" : "dark"

export const novaStatusColors = {
  light: { working: "#1d4ed8", warning: "#92400e", success: "#047857" },
  dark: { working: "#93c5fd", warning: "#fcd34d", success: "#6ee7b7" }
} as const satisfies Record<NovaMode, Record<"working" | "warning" | "success", Color>>

const colorsFor = (mode: NovaMode) => {
  const colors = novaColors[mode]
  const status = novaStatusColors[mode]
  return {
    mode,
    background: colors.background,
    foreground: colors.foreground,
    surface: colors.background,
    chrome: colors.sidebar,
    raised: colors.card,
    fill: colors.muted,
    hover: colors.accent,
    selected: colors.accent,
    border: colors.border,
    muted: colors["muted-foreground"],
    dim: colors["muted-foreground"],
    accent: colors.ring,
    working: status.working,
    blocked: status.warning,
    done: status.success,
    ansi1: colors.destructive,
    ansi2: status.success,
    solid: colors.primary,
    solid_foreground: colors["primary-foreground"]
  }
}

export type Palette = Readonly<ReturnType<typeof colorsFor>>

export const resolvePalette = (colors: Readonly<Record<string, string | undefined>>): Palette => colorsFor(colorMode(colors["background"]))
