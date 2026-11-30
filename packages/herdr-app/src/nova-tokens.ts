import type { Color } from "gpui-kit"

// Chromium rasterizes neutral OKLCH white at 10% alpha as premultiplied RGBA (25, 26, 26, 26).
const whiteAtTenPercent = "#f5ffff1a"

export const novaColors = {
  "dark": {
    "background": "#0a0a0a",
    "foreground": "#fafafa",
    "card": "#171717",
    "card-foreground": "#fafafa",
    "popover": "#171717",
    "popover-foreground": "#fafafa",
    "primary": "#e5e5e5",
    "primary-foreground": "#171717",
    "secondary": "#262626",
    "secondary-foreground": "#fafafa",
    "muted": "#262626",
    "muted-foreground": "#a1a1a1",
    "accent": "#262626",
    "accent-foreground": "#fafafa",
    "destructive": "#ff6467",
    "border": whiteAtTenPercent,
    "input": "#ffffff26",
    "ring": "#737373",
    "chart-1": "#d4d4d4",
    "chart-2": "#737373",
    "chart-3": "#525252",
    "chart-4": "#404040",
    "chart-5": "#262626",
    "sidebar": "#171717",
    "sidebar-foreground": "#fafafa",
    "sidebar-primary": "#1447e6",
    "sidebar-primary-foreground": "#fafafa",
    "sidebar-accent": "#262626",
    "sidebar-accent-foreground": "#fafafa",
    "sidebar-border": whiteAtTenPercent,
    "sidebar-ring": "#737373"
  },
  "light": {
    "background": "#ffffff",
    "foreground": "#0a0a0a",
    "card": "#ffffff",
    "card-foreground": "#0a0a0a",
    "popover": "#ffffff",
    "popover-foreground": "#0a0a0a",
    "primary": "#171717",
    "primary-foreground": "#fafafa",
    "secondary": "#f5f5f5",
    "secondary-foreground": "#171717",
    "muted": "#f5f5f5",
    "muted-foreground": "#737373",
    "accent": "#f5f5f5",
    "accent-foreground": "#171717",
    "destructive": "#e7000b",
    "border": "#e5e5e5",
    "input": "#e5e5e5",
    "ring": "#a1a1a1",
    "chart-1": "#d4d4d4",
    "chart-2": "#737373",
    "chart-3": "#525252",
    "chart-4": "#404040",
    "chart-5": "#262626",
    "sidebar": "#fafafa",
    "sidebar-foreground": "#0a0a0a",
    "sidebar-primary": "#171717",
    "sidebar-primary-foreground": "#fafafa",
    "sidebar-accent": "#f5f5f5",
    "sidebar-accent-foreground": "#171717",
    "sidebar-border": "#e5e5e5",
    "sidebar-ring": "#a1a1a1"
  }
} as const satisfies Readonly<Record<"light" | "dark", Readonly<Record<string, Color>>>>

export type NovaMode = keyof typeof novaColors

export const nova = {
  "unit": 4,
  "radius": {
    "xs": 2,
    "sm": 6,
    "md": 8,
    "lg": 10,
    "xl": 14,
    "2xl": 18,
    "3xl": 22,
    "4xl": 26
  },
  "font": {
    "sans": "OrcNovaMatched",
    // OrcNovaMatched has no italic face, and TextView cannot synthesize one.
    "richText": "Helvetica Neue",
    "mono": "Geist Mono"
  },
  "size": {
    "xs": 12,
    "body": 13,
    "sm": 14,
    "base": 16,
    "lg": 18,
    "xl": 20,
    "2xl": 24,
    "3xl": 30,
    "4xl": 36,
    "5xl": 48,
    "6xl": 60,
    "7xl": 72,
    "8xl": 96,
    "9xl": 128
  },
  "lineHeight": { xs: 16, body: 20, sm: 20, base: 24, lg: 28, xl: 28, "2xl": 32, "3xl": 36, "4xl": 40, "5xl": 48, "6xl": 60, "7xl": 72, "8xl": 96, "9xl": 128 },
  "weight": {
    "normal": 400,
    "medium": 500,
    "semibold": 600,
    "bold": 700
  },
  "border": 1,
  "shadow": {
    "2xs": "0 1px rgb(0 0 0 / 0.05)",
    "xs": "0 1px 2px 0 rgb(0 0 0 / 0.05)",
    "sm": "0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)",
    "md": "0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)",
    "lg": "0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)",
    "xl": "0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)",
    "2xl": "0 25px 50px -12px rgb(0 0 0 / 0.25)"
  }
} as const

export const space = (units: number): number => units * nova.unit
