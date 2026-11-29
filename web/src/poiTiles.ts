import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { boxAround, language, metersBetween, tileOf, type LatLng } from "./geo";
import { httpBytes, httpJson } from "./http";
import type { Place } from "./places";
import type { PlaceKind } from "./placeKinds";

/** The zoom at which the tiles have every point of interest. */
const ZOOM = 14;
const TILEJSON = "https://tiles.openfreemap.org/planet";
/**
 * Along a route, look at no more tiles than this. Out in the country a tile is a few dozen
 * kilobytes, in a city centre half a megabyte.
 */
const MAX_ALONG_TILES = 150;
/** How many stretches a route is cut into, to spread the search over all of it. */
const STRETCHES = 12;

/** [names] counts the languages the name is in. */
interface Poi {
  name: string | null;
  subclass: string;
  lat: number;
  lon: number;
  names: number;
}

let template: Promise<string> | null = null;
const cache = new Map<string, Poi[]>();

/** Runs [tasks] at most [limit] at a time. */
async function limited<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, async () => {
      while (next < tasks.length) {
        const k = next++;
        results[k] = await tasks[k]();
      }
    }),
  );
  return results;
}

/**
 * Every shop, café and the like near a spot, read straight from the map's street-level vector
 * tiles (OpenFreeMap, OpenMapTiles schema). Those always have every point of interest, whatever
 * the map happens to show, and come from a fast CDN, unlike the shared Overpass servers.
 */
export const PoiTiles = {
  /** Places of [kind] within [radius] meters of [center], closest first. */
  async near(kind: PlaceKind, center: LatLng, radius: number): Promise<Place[]> {
    const b = boxAround(center, radius);
    const tiles = tilesIn(b.south, b.west, b.north, b.east);
    return places(kind, await load(tiles), (p) => metersBetween(center, p) <= radius).sort((a, b) => metersBetween(center, a) - metersBetween(center, b));
  },

  /**
   * Places of [kind] within [radius] meters of [path]. The path is cut into stretches, and tiles
   * are read from all of them in turn, so what's found comes from the whole way from the start,
   * not just the first few kilometers: [onFound] gets everything so far after each batch.
   */
  async along(kind: PlaceKind, path: LatLng[], radius: number, onFound: (found: Place[]) => void | Promise<void>) {
    const ordered = new Set<string>();
    for (const p of path) {
      // The tile the route is in first, then any neighbours it passes close to.
      ordered.add(tileOf(p.lat, p.lon, ZOOM).join(","));
      const b = boxAround(p, radius);
      for (const t of tilesIn(b.south, b.west, b.north, b.east)) ordered.add(t);
    }
    const tiles = [...ordered];
    const size = Math.max(Math.ceil(tiles.length / STRETCHES), 1);
    const stretches: string[][] = [];
    for (let k = 0; k < tiles.length; k += size) stretches.push(tiles.slice(k, k + size));
    const share = Math.max(Math.floor(MAX_ALONG_TILES / stretches.length), 1);
    // Round and round the stretches: the first tile of each, then the second of each, ...
    const interleaved: string[] = [];
    for (let k = 0; k < share; k++) for (const s of stretches) if (s[k]) interleaved.push(s[k]);
    const found: Place[] = [];
    for (let k = 0; k < interleaved.length; k += 8) {
      found.push(...places(kind, await load(interleaved.slice(k, k + 8)), () => true));
      await onFound([...found]);
    }
  },
};

function places(kind: PlaceKind, pois: Poi[], keep: (p: Poi) => boolean): Place[] {
  const seen = new Set<string>();
  const out: Place[] = [];
  for (const p of pois) {
    if (!kind.subclasses.includes(p.subclass) || (p.name == null && kind.needsName) || !keep(p)) continue;
    const name = p.name ?? kind.label;
    // Neighbouring tiles share a margin, so the same place can come twice.
    const k = `${name}|${Math.trunc(p.lat * 1e4)}|${Math.trunc(p.lon * 1e4)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ name, subtitle: "", lat: p.lat, lon: p.lon, type: p.subclass, key: kind.key, prominence: prominence(p) });
  }
  return out;
}

/**
 * How well known a place seems. A name in many languages is the best sign there is in these
 * tiles: the Rijksmuseum has over fifty, a typical museum five, the corner shop one.
 */
const prominence = (p: Poi) => Math.min(Math.max(Math.log(1 + Math.max(p.names - 1, 0)) / Math.log(40), 0), 1);

async function load(tiles: string[]): Promise<Poi[]> {
  return (await limited(tiles.map((t) => () => tile(t)), 8)).flat();
}

async function tile(id: string): Promise<Poi[]> {
  const known = cache.get(id);
  if (known) return known;
  const [x, y] = id.split(",").map(Number);
  template ??= httpJson(TILEJSON).then((j: any) => j.tiles[0] as string).catch((e) => {
    template = null;
    throw e;
  });
  const url = (await template).replace("{z}", String(ZOOM)).replace("{x}", String(x)).replace("{y}", String(y));
  const pois = decode(await gunzip(await httpBytes(url)), x, y);
  cache.set(id, pois);
  if (cache.size > 48) cache.delete(cache.keys().next().value!);
  return pois;
}

/** Tiles usually arrive unzipped by the browser, but not when the server didn't say they're zipped. */
async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function tilesIn(south: number, west: number, north: number, east: number): string[] {
  const [x0, y0] = tileOf(north, west, ZOOM);
  const [x1, y1] = tileOf(south, east, ZOOM);
  const out: string[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push(`${x},${y}`);
  return out;
}

/** The "poi" layer of a Mapbox Vector Tile: names, kinds and where they are. */
function decode(bytes: Uint8Array, x: number, y: number): Poi[] {
  const layer = new VectorTile(new PbfReader(bytes)).layers.poi;
  if (!layer) return [];
  const localName = `name:${language}`;
  const out: Poi[] = [];
  for (let k = 0; k < layer.length; k++) {
    const f = layer.feature(k);
    if (f.type !== 1) continue;
    const props = f.properties;
    const subclass = props.subclass;
    if (typeof subclass !== "string") continue;
    const name = (typeof props.name === "string" && props.name.trim() ? props.name : null) ?? (typeof props[localName] === "string" ? (props[localName] as string) : null);
    const names = Object.keys(props).filter((key) => key.startsWith("name:")).length;
    const geometry = f.loadGeometry()[0]?.[0];
    if (!geometry) continue;
    const px = geometry.x / f.extent;
    const py = geometry.y / f.extent;
    if (px < 0 || px > 1 || py < 0 || py > 1) continue;
    const n = 1 << ZOOM;
    const lon = ((x + px) / n) * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + py)) / n))) * 180) / Math.PI;
    out.push({ name, subclass, lat, lon, names });
  }
  return out;
}
