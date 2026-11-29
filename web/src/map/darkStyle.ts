import { httpGet } from "../http";

interface Hsl {
  h: number;
  s: number;
  l: number;
  a: number;
}

/** How colorful the color is regardless of lightness; HSL saturation overstates pale colors. */
const chroma = (c: Hsl) => c.s * (1 - Math.abs(2 * c.l - 1));
/** This hue at another lightness, with the slight tint Material gives its neutrals. */
const tone = (c: Hsl, l: number, a: number): Hsl => ({ h: c.h, s: Math.min(c.s, 0.12), l, a });

/** Theme colors the map is built from. */
export interface Palette {
  neutral: Hsl;
  accent: Hsl;
}

export const palette = (surface: string, accent: string): Palette => ({ neutral: parse(surface)!, accent: parse(accent)! });

/**
 * A dark version of OpenFreeMap's detailed "liberty" style, in the app's Material colors.
 * Their own dark style leaves out POIs, 3D buildings and most landuse, so instead we restyle
 * liberty: land takes the theme's neutral surface tone, roads are lighter surface tones with
 * the important ones tinted by the theme's tertiary color, and water and greenery keep their
 * hue at low, Material-like chroma. Labels become light text on dark halos.
 */
export const DarkStyle = {
  styles: new Map<string, Promise<any>>(),

  /** The light style, downloaded once. */
  light(url: string): Promise<any> {
    let style = this.styles.get(url);
    if (!style) {
      style = httpGet(url, 20_000).then((t) => JSON.parse(t));
      style.catch(() => this.styles.delete(url));
      this.styles.set(url, style);
    }
    return style;
  },

  async load(url: string, p: Palette): Promise<any> {
    return darken(structuredClone(await this.light(url)), p);
  },
};

export function darken(style: any, p: Palette): any {
  for (const layer of style.layers ?? []) {
    const id = layer.id;
    const paint = (layer.paint ??= {});
    // The low-zoom shaded relief is a light image; keep it from glowing.
    if (layer.type === "raster") {
      paint["raster-brightness-max"] = 0.2;
      paint["raster-saturation"] = -0.8;
    }
    // Pattern fills are light sprites we can't recolor; just tone them down.
    if (layer.type === "fill" && paint["fill-pattern"]) paint["fill-opacity"] = 0.12;
    for (const key of Object.keys(paint)) {
      if (!key.endsWith("color")) continue;
      let transform: (c: Hsl) => Hsl;
      if (key === "text-color" || key === "icon-color") transform = (c) => label(c, p);
      else if (key === "text-halo-color" || key === "icon-halo-color") transform = (c) => tone(p.neutral, 0.09, c.a * 0.9);
      else if (key === "fill-extrusion-color") transform = (c) => tone(p.neutral, 0.17, c.a);
      else if (id === "building") transform = (c) => tone(p.neutral, key === "fill-outline-color" ? 0.18 : 0.15, c.a);
      else if (key === "line-color") transform = (c) => line(c, p);
      else transform = (c) => area(c, p);
      paint[key] = recolor(paint[key], transform);
    }
  }
  return style;
}

/** Recolors every color string in a value, including the ones inside expressions. */
function recolor(value: any, transform: (c: Hsl) => Hsl): any {
  if (typeof value === "string") {
    const c = parse(value);
    return c ? format(transform(c)) : value;
  }
  if (Array.isArray(value)) return value.map((v) => recolor(v, transform));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, recolor(v, transform)]));
  return value;
}

/**
 * Light-style lightness to dark tone. Keeps the original order (water below land below roads)
 * but squeezes everything into Material's dark surface range; land lands near
 * surfaceContainer, white roads near surfaceContainerHighest.
 */
function darkTone(l: number): number {
  const points = [[0, 0.05], [0.7, 0.085], [0.85, 0.105], [0.95, 0.125], [1, 0.23]];
  const upper = Math.max(points.findIndex((pt) => pt[0] >= l), 1);
  const [x0, y0] = points[upper - 1];
  const [x1, y1] = points[upper];
  return y0 + (y1 - y0) * Math.min(Math.max((l - x0) / (x1 - x0), 0), 1);
}

/** Land, landuse, water: neutral unless clearly colored, then the same hue, muted. */
const area = (c: Hsl, p: Palette): Hsl =>
  chroma(c) < 0.08 ? tone(p.neutral, darkTone(c.l), c.a) : { h: c.h, s: Math.min(Math.max(chroma(c) * 1.2, 0.18), 0.3), l: darkTone(c.l) + 0.02, a: c.a };

/**
 * Important roads are orange/yellow in liberty: a darker casing under a lighter fill. The
 * casing becomes a dark outline and the fill a light surface tone with a hint of the theme
 * accent, so main roads stand out without turning into bright bands.
 */
function line(c: Hsl, p: Palette): Hsl {
  const roadColor = chroma(c) > 0.15 && c.h >= 15 && c.h <= 70;
  if (roadColor && c.l < 0.75) return tone(p.neutral, 0.1, c.a);
  if (roadColor) return { h: p.accent.h, s: Math.min(p.accent.s, 0.18), l: 0.25 + 0.25 * (1 - c.l), a: c.a };
  return area(c, p);
}

const label = (c: Hsl, p: Palette): Hsl => (chroma(c) < 0.15 ? tone(p.neutral, 0.93 - 0.5 * c.l, c.a) : { h: c.h, s: Math.min(c.s, 0.4), l: 0.78, a: c.a });

const HEX = /^#([0-9a-fA-F]{3,8})$/;
const FUNCTIONAL = /^(rgba?|hsla?)\(([^)]*)\)$/;

export function parse(text: string): Hsl | null {
  const value = text.trim();
  const hex = HEX.exec(value);
  if (hex) {
    let digits = hex[1];
    if (digits.length === 3 || digits.length === 4) digits = [...digits].map((d) => d + d).join("");
    else if (digits.length !== 6 && digits.length !== 8) return null;
    const r = parseInt(digits.slice(0, 2), 16);
    const g = parseInt(digits.slice(2, 4), 16);
    const b = parseInt(digits.slice(4, 6), 16);
    const a = digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1;
    return rgbToHsl(r / 255, g / 255, b / 255, a);
  }
  const fn = FUNCTIONAL.exec(value);
  if (fn) {
    const parts = fn[2].split(",").map((s) => parseFloat(s.trim().replace(/%$/, "")));
    if (parts.length < 3 || parts.some(Number.isNaN)) return null;
    const a = parts[3] ?? 1;
    return fn[1].startsWith("rgb") ? rgbToHsl(parts[0] / 255, parts[1] / 255, parts[2] / 255, a) : { h: parts[0], s: parts[1] / 100, l: parts[2] / 100, a };
  }
  return null;
}

const format = (c: Hsl) =>
  `hsla(${Math.round(c.h)},${Math.round(Math.min(Math.max(c.s, 0), 1) * 100)}%,${(Math.min(Math.max(c.l, 0), 1) * 100).toFixed(1)}%,${c.a.toFixed(3)})`;

function rgbToHsl(r: number, g: number, b: number, a: number): Hsl {
  const high = Math.max(r, g, b);
  const low = Math.min(r, g, b);
  const l = (high + low) / 2;
  if (high === low) return { h: 0, s: 0, l, a };
  const d = high - low;
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (high === r) h = 60 * (((g - b) / d) % 6);
  else if (high === g) h = 60 * ((b - r) / d + 2);
  else h = 60 * ((r - g) / d + 4);
  return { h: (h + 360) % 360, s, l, a };
}

/** [style] with no labels, road numbers or icons, for a preview of what the map looks like. */
export const withoutLabels = (style: any) => ({ ...style, layers: style.layers.filter((l: any) => l.type !== "symbol") });
