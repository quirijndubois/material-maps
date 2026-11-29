import { ICONS } from "./icons.gen";

/**
 * A Material Symbol's path, by name: `i("map")`, or `i("map-fill")` for the filled one. Only
 * icons named like this are built in (see scripts/icons.ts), so always name them literally.
 */
export function i(name: string): string {
  return ICONS[name] ?? "";
}

/** A Material Symbol, [path] from [i], in the current text color. */
export function Icon({ path, size = 24, class: className, style, label }: {
  path: string;
  size?: number;
  class?: string;
  style?: any;
  label?: string;
}) {
  return (
    <svg
      class={`icon ${className ?? ""}`}
      width={size}
      height={size}
      viewBox="0 -960 960 960"
      fill="currentColor"
      style={style}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : "true"}
    >
      <path d={path} />
    </svg>
  );
}

/** Draws a Material Symbol's [path] on a canvas, [size] pixels across with its top left at x, y. */
export function drawIcon(ctx: CanvasRenderingContext2D, path: string, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 960, size / 960);
  ctx.translate(0, 960);
  ctx.fill(new Path2D(path));
  ctx.restore();
}
