import type { Vehicle } from "./settings";

/**
 * A tiny renderer for low-poly models, drawn straight onto a canvas: flat-shaded faces,
 * painted back to front, with a soft shadow on the ground. Plenty for a vehicle of a few hundred
 * faces, every frame.
 *
 * Models are in their own units: x to the right, y forward (the nose), z up, standing on z = 0
 * around the origin. A car is about 4.4 long.
 */
type Vec = [number, number, number];
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec, f: number): Vec => [a[0] * f, a[1] * f, a[2] * f];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalized = (a: Vec): Vec => {
  const l = Math.sqrt(dot(a, a));
  return l === 0 ? a : scale(a, 1 / l);
};

/** ARGB, as the Android app writes its colors. */
type Color = number;

/** One flat face; [emissive] ones (lights, engine glow) aren't shaded. */
interface Face {
  points: Vec[];
  color: Color;
  normal: Vec;
  emissive: boolean;
}

/** Light from the upper left, the way map apps light their buildings. */
const LIGHT = normalized([-0.4, 0.35, 0.85]);

const css = (c: Color, f = 1) => {
  const a = ((c >>> 24) & 255) / 255;
  const r = Math.min(255, ((c >>> 16) & 255) * f);
  const g = Math.min(255, ((c >>> 8) & 255) * f);
  const b = Math.min(255, (c & 255) * f);
  return `rgba(${r | 0},${g | 0},${b | 0},${a})`;
};

export class Model {
  private readonly groundPoints: Vec[];

  constructor(readonly faces: Face[]) {
    const seen = new Set<string>();
    this.groundPoints = faces.flatMap((f) => f.points).filter((p) => {
      const k = p.join(",");
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  /**
   * Draws the model with its ground center at ([cx], [cy]), [size] pixels to a unit, turned
   * [yaw] degrees clockwise from nose-up and seen from [tilt] degrees off straight down, as the
   * map's own tilt. [blur] softens the shadow.
   */
  draw(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, yaw: number, tilt: number, blur = 0) {
    const a = (yaw * Math.PI) / 180;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const t = (tilt * Math.PI) / 180;
    const ct = Math.cos(t);
    const st = Math.sin(t);
    // Turned to face where it's going; still in map space, z up.
    const turnX = (v: Vec) => v[0] * ca + v[1] * sa;
    const turnY = (v: Vec) => -v[0] * sa + v[1] * ca;
    const screenX = (x: number) => cx + x * size;
    const screenY = (y: number, z: number) => cy - (y * ct + z * st) * size;

    // The shadow: everything flattened onto the ground, nudged away from the light.
    const hull = convexHull(this.groundPoints.map((p) => [screenX(turnX(p) + 0.15), screenY(turnY(p) - 0.2, 0)]));
    if (hull.length >= 3) {
      ctx.save();
      if (blur > 0) ctx.filter = `blur(${blur / 2}px)`;
      ctx.fillStyle = "rgba(0,0,0,0.31)";
      ctx.beginPath();
      hull.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    const drawn: { face: Face; depth: number; light: number }[] = [];
    for (const face of this.faces) {
      const n = face.normal;
      const nx = turnX(n);
      const ny = turnY(n);
      // Faces turned away from the viewer are hidden behind the others.
      if (n[2] * ct - ny * st <= 0.01) continue;
      let depth = 0;
      for (const p of face.points) depth += p[2] * ct - turnY(p) * st;
      drawn.push({ face, depth: depth / face.points.length, light: 0.55 + 0.55 * Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + n[2] * LIGHT[2]) });
    }
    drawn.sort((x, y) => x.depth - y.depth);
    ctx.lineWidth = Math.max(0.6, size * 0.015);
    ctx.lineJoin = "round";
    for (const d of drawn) {
      ctx.beginPath();
      d.face.points.forEach((p, k) => {
        const x = screenX(turnX(p));
        const y = screenY(turnY(p), p[2]);
        if (k) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.closePath();
      const color = d.face.emissive ? css(d.face.color) : css(d.face.color, d.light);
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      ctx.fill();
      ctx.stroke();
    }
  }
}

function convexHull(points: number[][]): number[][] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: number[][] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: number[][] = [];
  for (const p of [...sorted].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

const TYRE = 0xff1c1c1c;
const HUB = 0xff9e9e9e;
const GLASS = 0xff34485f;
const HEADLIGHT = 0xfffff6c8;
const TAILLIGHT = 0xffe53935;

const same = (a: Vec, b: Vec) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

function newell(pts: Vec[]): Vec {
  let x = 0, y = 0, z = 0;
  pts.forEach((c, k) => {
    const n = pts[(k + 1) % pts.length];
    x += (c[1] - n[1]) * (c[2] + n[2]);
    y += (c[2] - n[2]) * (c[0] + n[0]);
    z += (c[0] - n[0]) * (c[1] + n[1]);
  });
  return [x, y, z];
}

const mean = (pts: Vec[]): Vec => scale(pts.reduce(add), 1 / pts.length);

interface BlockColors {
  top?: Color;
  sides?: Color;
  front?: Color;
  back?: Color;
  insetSide?: number;
  insetFront?: number;
  insetBack?: number;
  emissive?: boolean;
}

/** Builds a [Model] out of simple parts. Each part should be convex, so its normals point out. */
class ModelBuilder {
  private faces: Face[] = [];

  /** Faces over [points], each a list of indices and its color; normals point away from the part's middle. */
  part(points: Vec[], polygons: [number[], Color][], emissive = false) {
    const middle = mean(points);
    for (const [indices, color] of polygons) {
      const pts: Vec[] = [];
      for (const k of indices) if (!pts.length || !same(pts[pts.length - 1], points[k])) pts.push(points[k]);
      if (pts.length > 2 && same(pts[0], pts[pts.length - 1])) pts.pop();
      if (pts.length < 3) continue;
      let n = newell(pts);
      if (dot(n, n) === 0) continue;
      if (dot(n, sub(mean(pts), middle)) < 0) n = scale(n, -1);
      this.faces.push({ points: pts, color, normal: normalized(n), emissive });
    }
  }

  /**
   * A box from [x0]..[x1], [y0]..[y1], [z0]..[z1], its top pulled in at the sides, front and back
   * for sloping windows and bonnets.
   */
  block(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: Color, o: BlockColors = {}) {
    const s = o.insetSide ?? 0, f = o.insetFront ?? 0, b = o.insetBack ?? 0;
    this.hexa(
      [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]],
      [[x0 + s, y0 + b, z1], [x1 - s, y0 + b, z1], [x1 - s, y1 - f, z1], [x0 + s, y1 - f, z1]],
      color,
      o,
    );
  }

  /** Any six-sided solid: four corners at the bottom and four at the top, back left first, going round. */
  hexa(bottom: Vec[], top: Vec[], color: Color, o: BlockColors & { topColor?: Color } = {}) {
    const sides = o.sides ?? color;
    this.part(
      [...bottom, ...top],
      [
        [[0, 1, 2, 3], color],
        [[4, 5, 6, 7], o.topColor ?? o.top ?? color],
        [[0, 1, 5, 4], o.back ?? sides],
        [[1, 2, 6, 5], sides],
        [[2, 3, 7, 6], o.front ?? sides],
        [[3, 0, 4, 7], sides],
      ],
      o.emissive,
    );
  }

  /** A wheel at ([x], [y]) on the ground, its axle across. */
  wheel(x: number, y: number, r: number, width: number, segments = 8) {
    const points: Vec[] = [];
    for (const side of [x - width / 2, x + width / 2]) {
      for (let k = 0; k < segments; k++) {
        const a = (2 * Math.PI * k) / segments;
        points.push([side, y + r * Math.cos(a), r + r * Math.sin(a)]);
      }
    }
    const polygons: [number[], Color][] = [
      [Array.from({ length: segments }, (_, k) => k), HUB],
      [Array.from({ length: segments }, (_, k) => segments + k), HUB],
    ];
    for (let k = 0; k < segments; k++) {
      const j = (k + 1) % segments;
      polygons.push([[k, j, segments + j, segments + k], TYRE]);
    }
    this.part(points, polygons);
  }

  /** A solid of revolution around a vertical axis at ([cx], [cy]): [profile] is (radius, height) from bottom to top. */
  lathe(cx: number, cy: number, profile: [number, number][], segments: number, color: (center: Vec, normal: Vec) => Color) {
    this.colored(...this.surface(profile.length, segments, (ring, k) => {
      const [r, z] = profile[ring];
      const a = (2 * Math.PI * k) / segments;
      return [cx + r * Math.sin(a), cy + r * Math.cos(a), z];
    }), color);
  }

  ellipsoid(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, color: Color | ((center: Vec, normal: Vec) => Color), segments = 10, rings = 6) {
    this.colored(...this.surface(rings + 1, segments, (ring, k) => {
      const phi = (Math.PI * ring) / rings - Math.PI / 2;
      const a = (2 * Math.PI * k) / segments;
      return [cx + rx * Math.cos(phi) * Math.sin(a), cy + ry * Math.cos(phi) * Math.cos(a), cz + rz * Math.sin(phi)];
    }), typeof color === "number" ? () => color : color);
  }

  private surface(rings: number, segments: number, at: (ring: number, k: number) => Vec): [Vec[], number[][]] {
    const points: Vec[] = [];
    for (let ring = 0; ring < rings; ring++) for (let k = 0; k < segments; k++) points.push(at(ring, k));
    // The caps at both ends, then the bands between rings.
    const quads: number[][] = [Array.from({ length: segments }, (_, k) => k), Array.from({ length: segments }, (_, k) => (rings - 1) * segments + k)];
    for (let ring = 0; ring < rings - 1; ring++) {
      for (let k = 0; k < segments; k++) {
        const j = (k + 1) % segments;
        quads.push([ring * segments + k, ring * segments + j, (ring + 1) * segments + j, (ring + 1) * segments + k]);
      }
    }
    return [points, quads];
  }

  private colored(points: Vec[], quads: number[][], color: (center: Vec, normal: Vec) => Color) {
    const middle = mean(points);
    this.part(points, quads.map((q) => {
      const pts = q.map((k) => points[k]);
      const center = mean(pts);
      let n = newell(pts);
      if (dot(n, sub(center, middle)) < 0) n = scale(n, -1);
      return [q, color(center, normalized(n))];
    }));
  }

  /** Head and tail lights on both sides of a body [halfWidth] wide, from [back] to [front]. */
  lights(halfWidth: number, back: number, front: number, z0: number, z1: number, size = 0.3) {
    for (const s of [-1, 1]) {
      const outer = s * (halfWidth - 0.08);
      const inner = s * (halfWidth - 0.08 - size);
      this.block(Math.min(outer, inner), Math.max(outer, inner), front - 0.03, front + 0.02, z0, z1, HEADLIGHT, { emissive: true });
      this.block(Math.min(outer, inner), Math.max(outer, inner), back - 0.02, back + 0.03, z0, z1, TAILLIGHT, { emissive: true });
    }
  }

  fourWheels(x: number, front: number, back: number, r: number, width: number) {
    for (const s of [-1, 1]) {
      this.wheel(s * x, front, r, width);
      this.wheel(s * x, back, r, width);
    }
  }

  /** A thin slab between two x values in either order. */
  side(s: number, a: number, b: number, y0: number, y1: number, z0: number, z1: number, color: Color) {
    this.block(Math.min(s * a, s * b), Math.max(s * a, s * b), y0, y1, z0, z1, color);
  }

  build() {
    return new Model(this.faces);
  }
}

/** Low-poly models of the vehicles, nose forward (+y). */
const BUILDERS: Record<Exclude<Vehicle, "Arrow">, (b: ModelBuilder) => void> = {
  Taxi(b) {
    const yellow = 0xfff7c21b;
    b.fourWheels(0.86, 1.35, -1.35, 0.34, 0.26);
    b.block(-0.9, 0.9, -2.2, 2.2, 0.3, 0.85, yellow, { insetSide: 0.06, insetFront: 0.25, insetBack: 0.1 });
    b.block(-0.78, 0.78, -1.0, 0.75, 0.85, 1.38, yellow, { sides: GLASS, insetSide: 0.1, insetFront: 0.38, insetBack: 0.3 });
    // The sign on the roof, and the checkered band down the sides.
    b.block(-0.3, 0.3, -0.25, 0.05, 1.38, 1.58, 0xfffffdf2, { insetSide: 0.03 });
    for (const s of [-1, 1]) {
      for (let k = 0; k < 8; k += 2) {
        const y = -1.2 + k * 0.3;
        b.side(s, 0.89, 0.92, y, y + 0.3, 0.55, 0.66, 0xff1a1a1a);
      }
    }
    b.lights(0.9, -2.2, 2.2, 0.55, 0.7);
  },
  /** The little lime-green Mini with a black bonnet, and the padlock on the door. */
  BeanMini(b) {
    const green = 0xffa4b83c;
    b.fourWheels(0.72, 1.0, -1.0, 0.26, 0.2);
    b.block(-0.75, 0.75, -1.5, 1.5, 0.25, 0.78, green, { insetSide: 0.04, insetFront: 0.1, insetBack: 0.05 });
    b.block(-0.7, 0.7, -1.05, 0.55, 0.78, 1.3, green, { sides: GLASS, insetSide: 0.06, insetFront: 0.16, insetBack: 0.08 });
    b.block(-0.67, 0.67, 0.58, 1.4, 0.78, 0.81, 0xff1e1e1e);
    b.block(0.74, 0.8, 0.05, 0.25, 0.42, 0.6, 0xffb8b8b8);
    // A chrome grille and round-ish headlights.
    b.block(-0.35, 0.35, 1.49, 1.53, 0.38, 0.62, 0xffcfd8dc);
    b.lights(0.75, -1.5, 1.5, 0.5, 0.65, 0.2);
  },
  /** The stainless-steel time machine with gull-wing doors. */
  Delorean(b) {
    const steel = 0xffb9c0c4;
    b.fourWheels(0.86, 1.3, -1.35, 0.33, 0.26);
    // A wedge: low at the nose, high at the back.
    b.hexa([[-0.95, -2.1, 0.28], [0.95, -2.1, 0.28], [0.95, 2.1, 0.28], [-0.95, 2.1, 0.28]], [[-0.9, -2.05, 0.82], [0.9, -2.05, 0.82], [0.85, 2.0, 0.55], [-0.85, 2.0, 0.55]], steel);
    b.hexa(
      [[-0.72, -0.95, 0.74], [0.72, -0.95, 0.74], [0.72, 0.55, 0.65], [-0.72, 0.55, 0.65]],
      [[-0.6, -0.8, 1.15], [0.6, -0.8, 1.15], [0.6, -0.15, 1.15], [-0.6, -0.15, 1.15]],
      steel,
      { sides: GLASS, front: GLASS, back: 0xff2a2a2a },
    );
    // Louvers over the rear window, and the glowing coil out back.
    for (let k = 0; k < 5; k++) {
      const y = -1.95 + k * 0.18;
      b.block(-0.6, 0.6, y, y + 0.09, 0.76, 0.84, 0xff262626);
    }
    b.block(-0.25, 0.25, -2.16, -2.1, 0.35, 0.5, 0xff80deea, { emissive: true });
    b.lights(0.95, -2.1, 2.1, 0.42, 0.5);
  },
  /** The white racing Beetle with red, white and blue stripes. */
  Herbie(b) {
    const white = 0xfff4f3ee;
    const stripes = (center: Vec, normal: Vec): Color => {
      const x = Math.abs(center[0]);
      if (normal[2] < 0.45) return white;
      if (x < 0.1) return 0xffd32f2f;
      if (x < 0.16) return white;
      if (x < 0.24) return 0xff1e3f8f;
      return white;
    };
    b.fourWheels(0.8, 1.25, -1.3, 0.32, 0.22);
    b.ellipsoid(0, 0, 0.55, 0.88, 2.05, 0.42, stripes, 16, 8);
    b.ellipsoid(0, -0.3, 0.82, 0.68, 0.98, 0.5, (center, normal) => (normal[2] < 0.55 && center[2] > 0.9 ? GLASS : stripes(center, normal)), 16, 8);
    // The number on the bonnet.
    b.ellipsoid(0, 1.35, 0.9, 0.22, 0.22, 0.03, 0xfffafafa, 10, 3);
    b.block(-0.05, 0.05, 1.25, 1.45, 0.9, 0.94, 0xff1a1a1a);
    b.block(-0.75, 0.75, 2.0, 2.1, 0.3, 0.4, 0xffcfd8dc);
    b.block(-0.75, 0.75, -2.1, -2.0, 0.3, 0.4, 0xffcfd8dc);
    b.lights(0.8, -1.95, 1.95, 0.5, 0.62, 0.22);
  },
  /** The battered round freighter with its two front prongs and the cockpit off to the side. */
  Falcon(b) {
    const hull = 0xffcbcbc4;
    const dark = 0xff8e8e88;
    // Panels in two shades, like the real thing's patchwork.
    b.lathe(0, 0, [[0, 0.25], [1.7, 0.25], [1.76, 0.4], [1.6, 0.56], [0.9, 0.74], [0, 0.8]], 16, (c) => ((Math.trunc(c[0] * 2) + Math.trunc(c[1] * 2)) % 3 === 0 ? dark : hull));
    // The two prongs: wide where they leave the hull, tapering on the outside to a squared-off
    // tip, and sloping down to it. A gap between them, straight inner edges.
    for (const s of [-1, 1]) {
      const v = (x: number, y: number, z: number): Vec => [s * x, y, z];
      const side = (p: Vec[]) => (s < 0 ? p : [p[1], p[0], p[3], p[2]]);
      b.hexa(side([v(0.28, 0.8, 0.3), v(1.12, 0.8, 0.3), v(0.82, 1.95, 0.3), v(0.28, 1.95, 0.3)]), side([v(0.32, 0.8, 0.6), v(1.02, 0.8, 0.58), v(0.76, 1.95, 0.52), v(0.32, 1.95, 0.52)]), dark, { topColor: hull, sides: hull });
      b.hexa(side([v(0.28, 1.95, 0.3), v(0.82, 1.95, 0.3), v(0.66, 2.65, 0.32), v(0.3, 2.65, 0.32)]), side([v(0.32, 1.95, 0.52), v(0.76, 1.95, 0.52), v(0.6, 2.55, 0.45), v(0.34, 2.55, 0.45)]), dark, { topColor: hull, sides: hull });
      // Greebles: pipes and plates along the top.
      b.side(s, 0.42, 0.6, 1.05, 1.75, 0.54, 0.62, dark);
      b.side(s, 0.66, 0.8, 1.0, 1.3, 0.54, 0.6, dark);
      b.side(s, 0.4, 0.56, 2.05, 2.4, 0.47, 0.53, dark);
    }
    // Cockpit tube on the right, its window at the front.
    b.block(1.05, 1.5, 0.2, 0.9, 0.32, 0.6, hull);
    b.block(1.4, 1.85, 0.4, 1.55, 0.32, 0.66, hull, { insetFront: 0.12, insetSide: 0.04 });
    b.block(1.48, 1.77, 1.55, 1.72, 0.38, 0.58, GLASS, { insetFront: 0.08 });
    // Dish, gun turret, and the blue engine glow along the back.
    b.ellipsoid(-0.65, 0.35, 0.88, 0.38, 0.38, 0.08, 0xffe0e0da, 10, 3);
    b.block(-0.12, 0.12, -0.12, 0.12, 0.78, 0.9, dark);
    for (let k = -5; k <= 5; k++) {
      const a = Math.PI + k * 0.11;
      const x = 1.74 * Math.sin(a);
      const y = 1.74 * Math.cos(a);
      b.block(x - 0.16, x + 0.16, y - 0.03, y + 0.03, 0.28, 0.5, 0xff7fe3ff, { emissive: true });
    }
  },
  /** The red London double-decker. */
  Routemaster(b) {
    const red = 0xffc8102e;
    for (const s of [-1, 1]) {
      b.wheel(s * 0.86, 1.75, 0.45, 0.3);
      b.wheel(s * 0.86, -1.55, 0.45, 0.3);
    }
    b.block(-1, 1, -2.6, 2.6, 0.3, 1.75, red);
    b.block(-1.01, 1.01, -2.61, 2.61, 1.75, 1.86, 0xfff2e6c8);
    b.block(-1, 1, -2.6, 2.6, 1.86, 2.75, red, { insetSide: 0.06, insetFront: 0.08, insetBack: 0.08 });
    // Windows on both decks, all round.
    for (const [z0, z1] of [[1.05, 1.55], [2.05, 2.5]]) {
      for (const s of [-1, 1]) b.side(s, 1.0, 1.025, -2.3, 2.35, z0, z1, GLASS);
      b.block(-0.88, 0.88, 2.6, 2.63, z0, z1, GLASS);
      b.block(-0.88, 0.88, -2.63, -2.6, z0, z1, GLASS);
    }
    b.lights(1, -2.6, 2.6, 0.5, 0.68, 0.26);
  },
  /** The groovy green-and-blue van with flowers. */
  MysteryVan(b) {
    const green = 0xff5dae49;
    const blue = 0xff7ec8da;
    b.fourWheels(0.86, 1.45, -1.45, 0.36, 0.26);
    b.block(-0.95, 0.95, -2.2, 2.25, 0.3, 1.0, green, { insetFront: 0.05 });
    b.hexa([[-0.95, -2.2, 1.0], [0.95, -2.2, 1.0], [0.95, 2.2, 1.0], [-0.95, 2.2, 1.0]], [[-0.9, -2.15, 1.9], [0.9, -2.15, 1.9], [0.9, 1.5, 1.9], [-0.9, 1.5, 1.9]], blue, { front: GLASS });
    // Orange flowers down the sides, a roof rack, and a spare tyre on the nose.
    for (const s of [-1, 1]) {
      for (const y of [-1.4, -0.3, 0.8]) b.side(s, 0.95, 0.985, y, y + 0.35, 0.5, 0.8, 0xfff28c28);
      b.side(s, 0.95, 0.98, 0.3, 1.4, 1.25, 1.65, GLASS);
    }
    b.block(-0.7, 0.7, -1.6, 0.9, 1.9, 1.98, 0xff3e3e3e);
    b.block(-0.3, 0.3, 2.25, 2.35, 0.4, 0.95, TYRE);
    b.lights(0.95, -2.2, 2.25, 0.55, 0.72);
  },
  /** A classic silver saucer with someone small and green under the dome. */
  Saucer(b) {
    const metal = 0xffb8c2cc;
    b.lathe(0, 0, [[0, 0.55], [0.8, 0.6], [1.7, 0.95], [1.75, 1.05], [1.0, 1.25], [0, 1.3]], 16, () => metal);
    for (let k = 0; k < 12; k++) {
      const a = (2 * Math.PI * k) / 12;
      const x = 1.74 * Math.sin(a);
      const y = 1.74 * Math.cos(a);
      const color = k === 0 ? 0xff76ff03 : k % 2 === 0 ? 0xffffeb3b : 0xffff7043;
      b.block(x - 0.09, x + 0.09, y - 0.09, y + 0.09, 0.96, 1.08, color, { emissive: true });
    }
    b.ellipsoid(0, 0, 1.45, 0.26, 0.26, 0.3, 0xff7cb342);
    b.block(-0.16, -0.05, 0.2, 0.26, 1.52, 1.6, 0xff111111);
    b.block(0.05, 0.16, 0.2, 0.26, 1.52, 1.6, 0xff111111);
    b.ellipsoid(0, 0, 1.28, 0.72, 0.72, 0.6, 0x8890d5ff, 12, 6);
  },
  RubberDuck(b) {
    const yellow = 0xffffd54f;
    b.ellipsoid(0, -0.2, 0.6, 0.95, 1.25, 0.6, yellow, 12, 6);
    for (const s of [-1, 1]) b.ellipsoid(s * 0.82, -0.25, 0.75, 0.2, 0.6, 0.25, 0xfff2b830, 8, 4);
    b.block(-0.22, 0.22, -1.6, -1.25, 0.75, 1.15, yellow, { insetBack: 0.2, insetSide: 0.06 });
    b.ellipsoid(0, 0.8, 1.38, 0.55, 0.55, 0.55, yellow, 12, 6);
    b.block(-0.26, 0.26, 1.25, 1.85, 1.18, 1.36, 0xffff8f00, { insetFront: 0.14, insetSide: 0.08 });
    for (const s of [-1, 1]) b.side(s, 0.22, 0.36, 1.2, 1.32, 1.48, 1.6, 0xff111111);
  },
};

const models = new Map<Vehicle, Model>();

/** The 3D model, or null for the plain arrow. */
export function vehicleModel(v: Vehicle): Model | null {
  if (v === "Arrow") return null;
  let m = models.get(v);
  if (!m) {
    const b = new ModelBuilder();
    BUILDERS[v](b);
    m = b.build();
    models.set(v, m);
  }
  return m;
}

/** The navigation arrow, as on Android: pointing up, in [color] with a white outline. */
export const ARROW_PATH = "M12,2.5L4.8,19.8L5.4,20.4L12,17.6L18.6,20.4L19.2,19.8Z";

/** On-screen size of one model unit: a car comes out about 50 px long. */
export const VEHICLE_SCALE = 11.5;
/** Up to this zoom the vehicle keeps its size on screen; past it, it grows with the map. */
export const GROW_FROM_ZOOM = 15;
export const MAX_GROWTH = 2.2;
