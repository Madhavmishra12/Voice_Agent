// Fcoused charcoal, gold, and teal tokens for the embedded Stack Auth form.
// Stack's theme parser does not accept OKLCH strings, so keep these in hex.

import type { StackTheme } from "@stackframe/stack";
import type { ComponentProps } from "react";

type ThemeConfig = NonNullable<ComponentProps<typeof StackTheme>["theme"]>;

export const stackAuthDarkTheme: ThemeConfig = {
  dark: {
    background: "#10131b",
    foreground: "#f3f5fa",
    card: "#171b26",
    cardForeground: "#f3f5fa",
    popover: "#171b26",
    popoverForeground: "#f3f5fa",
    primary: "#d6a84f",
    primaryForeground: "#17130b",
    secondary: "#1d2330",
    secondaryForeground: "#b1b9c7",
    muted: "#1d2330",
    mutedForeground: "#858e9f",
    accent: "#302719",
    accentForeground: "#f0d28a",
    destructive: "#f87171",
    destructiveForeground: "#17130b",
    border: "#2b3241",
    input: "#1d2330",
    ring: "#f0d28a",
  },
  radius: "1rem",
};
