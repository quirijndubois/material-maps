import { PbfWriter } from "pbf";

/**
 * Contour lines as vector tiles, made in the browser: no server has them for free. The map asks
 * for them at contours://z/x/y, which the app answers from the same elevation tiles the terrain
 * shading uses. Each tile is traced with marching squares on the elevation grid, plus the first
 * row and column of its neighbours, so the lines run on without a gap from one tile into the
 * next.
 */
export const CONTOUR_TILES = "contours://{z}/{x}/{y}";
export const CONTOUR_LAYER = "contours";
export const CONTOUR_MIN_ZOOM = 9;
/** Closer in, the elevation data has nothing finer, and the tiles are enlarged. */
export const CONTOUR_MAX_ZOOM = 14;
const DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
const SIZE = 256;
const EXTENT = 4096;
const MAJOR_EVERY = 5;
/**
 * Below this the elevation data is the sea floor, whose lines would only clutter the water. The
 * lowest polder in the Netherlands is at 7 meters below sea level.
 */
const LOWEST = -10;

/** Meters between lines at each zoom. */
const interval = (z: number) => (z <= 9 ? 200 : z === 10 ? 100 : z === 11 ? 50 : z === 12 ? 20 : 10);

const dems = new Map<string, Promise<Float32Array | null>>();

/** Elevation in meters at each pixel of a Terrarium tile, or null if it can't be had. */
function dem(z: number, x: number, y: number): Promise<Float32Array | null> {
  const key = `${z}/${x}/${y}`;
  let known = dems.get(key);
  if (!known) {
    known = (async () => {
      try {
        const response = await fetch(DEM.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
        if (!response.ok) return null;
        const bitmap = await createImageBitmap(await response.blob());
        if (bitmap.width !== SIZE || bitmap.height !== SIZE) return null;
        const canvas = new OffscreenCanvas(SIZE, SIZE);
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        ctx.drawImage(bitmap, 0, 0);
        const p = ctx.getImageData(0, 0, SIZE, SIZE).data;
        const meters = new Float32Array(SIZE * SIZE);
        for (let k = 0; k < meters.length; k++) meters[k] = p[k * 4] * 256 + p[k * 4 + 1] + p[k * 4 + 2] / 256 - 32768;
        return meters;
      } catch {
        return null;
      }
    })();
    known.then((v) => v == null && dems.delete(key));
    dems.set(key, known);
    if (dems.size > 24) dems.delete(dems.keys().next().value!);
  }
  return known;
}

export async function contourTile(z: number, x: number, y: number, signal: AbortSignal): Promise<ArrayBuffer> {
  const n = 1 << z;
  // The neighbours only add a seam; without them the tile still has all its own lines.
  const [here, right, below, corner] = await Promise.all([
    dem(z, x, y),
    dem(z, (x + 1) % n, y),
    y + 1 < n ? dem(z, x, y + 1) : null,
    y + 1 < n ? dem(z, (x + 1) % n, y + 1) : null,
  ]);
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  if (!here) throw new Error(`No elevation for ${z}/${x}/${y}`);
  const w = right ? SIZE + 1 : SIZE;
  const h = below ? SIZE + 1 : SIZE;
  const grid = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let k = 0; k < w; k++) {
      grid[j * w + k] =
        k < SIZE && j < SIZE ? here[j * SIZE + k] : k === SIZE && j < SIZE ? right![j * SIZE] : k < SIZE ? below![k] : corner?.[0] ?? below![SIZE - 1];
    }
  }
  const step = interval(z);
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of grid) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const lines: [number, number[][]][] = [];
  for (let level = Math.max(Math.ceil(lo / step), Math.ceil(LOWEST / step)) * step; level <= Math.floor(hi); level += step) {
    for (const line of trace(grid, w, h, level)) lines.push([level, line]);
  }
  return encode(lines, step * MAJOR_EVERY);
}

/**
 * The lines at [level] through [grid], as points in tile units. Every point lies on an edge
 * between two grid points, which is how the pieces from neighbouring cells find each other.
 */
function trace(grid: Float32Array, w: number, h: number, level: number): number[][][] {
  // Edges: across from (i, j) to (i + 1, j) are j * w + i; down from (i, j) are w * h + j * w + i.
  const points = new Map<number, number[]>();
  const links = new Map<number, [number, number]>();
  const point = (edge: number) => {
    if (!points.has(edge)) {
      const down = edge >= w * h;
      const k = down ? edge - w * h : edge;
      const i = k % w;
      const j = (k - i) / w;
      const a = grid[k];
      const b = grid[down ? k + w : k + 1];
      const t = Math.min(Math.max((level - a) / (b - a), 0), 1);
      const gx = i + (down ? 0 : t);
      const gy = j + (down ? t : 0);
      // Grid points are pixel centers.
      points.set(edge, [Math.round(((gx + 0.5) / SIZE) * EXTENT), Math.round(((gy + 0.5) / SIZE) * EXTENT)]);
    }
    return edge;
  };
  const link = (a: number, b: number) => {
    for (const [from, to] of [[a, b], [b, a]]) {
      const l = links.get(from);
      if (!l) links.set(from, [to, -1]);
      else l[1] = to;
    }
  };
  for (let j = 0; j < h - 1; j++) {
    for (let i = 0; i < w - 1; i++) {
      const k = j * w + i;
      const tl = grid[k] >= level;
      const tr = grid[k + 1] >= level;
      const br = grid[k + w + 1] >= level;
      const bl = grid[k + w] >= level;
      const c = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);
      if (c === 0 || c === 15) continue;
      const top = k;
      const bottom = k + w;
      const left = w * h + k;
      const right = w * h + k + 1;
      switch (c) {
        case 1: case 14: link(point(left), point(bottom)); break;
        case 2: case 13: link(point(bottom), point(right)); break;
        case 3: case 12: link(point(left), point(right)); break;
        case 4: case 11: link(point(top), point(right)); break;
        case 6: case 9: link(point(top), point(bottom)); break;
        case 7: case 8: link(point(left), point(top)); break;
        case 5: case 10: {
          // A saddle: the middle decides which corners are joined.
          const middle = (grid[k] + grid[k + 1] + grid[k + w] + grid[k + w + 1]) / 4 >= level;
          if ((c === 5) === middle) {
            link(point(left), point(top));
            link(point(bottom), point(right));
          } else {
            link(point(left), point(bottom));
            link(point(top), point(right));
          }
        }
      }
    }
  }
  // Walk the links into lines: first from the loose ends, then round the closed loops.
  const seen = new Set<number>();
  const lines: number[][][] = [];
  const walk = (start: number) => {
    const line: number[][] = [];
    let previous = -1;
    let current = start;
    while (current !== -1 && !seen.has(current)) {
      seen.add(current);
      line.push(points.get(current)!);
      const l = links.get(current)!;
      const next = l[0] !== previous ? l[0] : l[1];
      previous = current;
      current = next;
    }
    if (current === start) line.push(points.get(start)!);
    if (line.length >= 2) lines.push(line);
  };
  for (const [edge, l] of links) if (l[1] === -1 && !seen.has(edge)) walk(edge);
  for (const edge of links.keys()) if (!seen.has(edge)) walk(edge);
  return lines;
}

const zigzag = (n: number) => (n << 1) ^ (n >> 31);
const command = (id: number, count: number) => (id & 7) | (count << 3);

/** The lines as a Mapbox Vector Tile with one layer: `ele` in meters, and `major`. */
function encode(lines: [number, number[][]][], major: number): ArrayBuffer {
  const values: (number | boolean)[] = [];
  const valueIndex = new Map<string, number>();
  const value = (v: number | boolean) => {
    const key = `${typeof v}:${v}`;
    let k = valueIndex.get(key);
    if (k == null) {
      k = values.length;
      values.push(v);
      valueIndex.set(key, k);
    }
    return k;
  };
  const features: { tags: number[]; geometry: number[] }[] = [];
  for (const [level, line] of lines) {
    // Moves from point to point, leaving out those that round to the same spot.
    const deltas: number[] = [];
    let cx = 0;
    let cy = 0;
    line.forEach((p, k) => {
      if (k > 0 && p[0] === cx && p[1] === cy) return;
      deltas.push(zigzag(p[0] - cx), zigzag(p[1] - cy));
      cx = p[0];
      cy = p[1];
    });
    const count = deltas.length / 2;
    if (count < 2) continue;
    features.push({
      tags: [0, value(level), 1, value(level % major === 0)],
      geometry: [command(1, 1), deltas[0], deltas[1], command(2, count - 1), ...deltas.slice(2)],
    });
  }
  const pbf = new PbfWriter();
  pbf.writeMessage(3, (_: unknown, layer: PbfWriter) => {
    layer.writeVarintField(15, 2);
    layer.writeStringField(1, CONTOUR_LAYER);
    for (const f of features) {
      layer.writeMessage(2, (__: unknown, feature: PbfWriter) => {
        feature.writePackedVarint(2, f.tags);
        feature.writeVarintField(3, 2);
        feature.writePackedVarint(4, f.geometry);
      }, null);
    }
    layer.writeStringField(3, "ele");
    layer.writeStringField(3, "major");
    for (const v of values) {
      layer.writeMessage(4, (__: unknown, m: PbfWriter) => {
        if (typeof v === "boolean") m.writeBooleanField(7, v);
        else m.writeSVarintField(6, v);
      }, null);
    }
    layer.writeVarintField(5, EXTENT);
  }, null);
  const out = pbf.finish();
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}
