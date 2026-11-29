import { argbFromHex, hexFromArgb, Hct, MaterialDynamicColors, SchemeTonalSpot } from "@material/material-color-utilities";

/**
 * The app's colors: a Material 3 scheme from one seed color, the app's own green. On Android 12+
 * the app takes them from the wallpaper; a browser has none to offer, so this is the palette the
 * app has without it.
 */
export const SEED = "#1B6B50";

const ROLES = [
  "primary", "onPrimary", "primaryContainer", "onPrimaryContainer",
  "secondary", "onSecondary", "secondaryContainer", "onSecondaryContainer",
  "tertiary", "onTertiary", "tertiaryContainer", "onTertiaryContainer",
  "error", "onError", "errorContainer", "onErrorContainer",
  "surface", "onSurface", "onSurfaceVariant", "surfaceVariant",
  "surfaceContainerLowest", "surfaceContainerLow", "surfaceContainer", "surfaceContainerHigh", "surfaceContainerHighest",
  "outline", "outlineVariant", "inverseSurface", "inverseOnSurface", "inversePrimary", "scrim", "shadow",
] as const;

export type ColorRole = (typeof ROLES)[number];
export type Scheme = Record<ColorRole, string>;

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

export function scheme(dark: boolean): Scheme {
  const s = new SchemeTonalSpot(Hct.fromInt(argbFromHex(SEED)), dark, 0);
  const out = {} as Scheme;
  for (const role of ROLES) out[role] = hexFromArgb((MaterialDynamicColors as any)[role].getArgb(s));
  return out;
}

/** Puts [colors] on the page as CSS variables, `--md-primary` and so on. */
export function applyScheme(colors: Scheme, dark: boolean) {
  const root = document.documentElement;
  for (const role of ROLES) root.style.setProperty(`--md-${kebab(role)}`, colors[role]);
  root.style.colorScheme = dark ? "dark" : "light";
  root.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", colors.surface);
}

/** [color] mixed with black by [amount], 0 to 1. */
export function darker(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c * (1 - amount));
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => mix(c).toString(16).padStart(2, "0")).join("")}`;
}
