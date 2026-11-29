/** A point on the map. */
export interface LatLng {
  lat: number;
  lon: number;
}

export const ll = (lat: number, lon: number): LatLng => ({ lat, lon });

const EARTH_RADIUS = 6_371_000;
export const METERS_PER_DEGREE = (EARTH_RADIUS * Math.PI) / 180;

export const toRadians = (d: number) => (d * Math.PI) / 180;
export const toDegrees = (r: number) => (r * 180) / Math.PI;
export const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

export function metersBetween(a: LatLng, b: LatLng): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return metersBetween(ll(lat1, lon1), ll(lat2, lon2)) / 1000;
}

/** Initial compass bearing from [a] to [b], 0..360 degrees. */
export function bearingBetween(a: LatLng, b: LatLng): number {
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const dLon = toRadians(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (toDegrees(Math.atan2(y, x)) + 360) % 360;
}

export function interpolate(a: LatLng, b: LatLng, t: number): LatLng {
  return ll(a.lat + (b.lat - a.lat) * t, a.lon + (b.lon - a.lon) * t);
}

/** Decodes an encoded polyline; Valhalla uses six digits of precision, MOTIS seven. */
export function decodePolyline(encoded: string, precision = 6): LatLng[] {
  const factor = Math.pow(10, precision);
  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    // Doubles rather than bit operations: seven digits overflow 32-bit integers.
    let result = 0;
    let shift = 1;
    let b: number;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result += (b & 0x1f) * shift;
      shift *= 32;
    } while (b >= 0x20);
    return result % 2 === 1 ? -(result + 1) / 2 : result / 2;
  };
  while (index < encoded.length) {
    lat += next();
    lon += next();
    points.push(ll(lat / factor, lon / factor));
  }
  return points;
}

/** South-west and north-east corners. */
export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export function boundsOf(points: LatLng[]): Bounds {
  let south = 90, west = 180, north = -90, east = -180;
  for (const p of points) {
    south = Math.min(south, p.lat);
    north = Math.max(north, p.lat);
    west = Math.min(west, p.lon);
    east = Math.max(east, p.lon);
  }
  return { south, west, north, east };
}

export const boundsContains = (b: Bounds, p: LatLng) => p.lat >= b.south && p.lat <= b.north && p.lon >= b.west && p.lon <= b.east;

export const boundsContainsBounds = (outer: Bounds, inner: Bounds) =>
  inner.south >= outer.south && inner.north <= outer.north && inner.west >= outer.west && inner.east <= outer.east;

export const boundsCenter = (b: Bounds) => ll((b.south + b.north) / 2, (b.west + b.east) / 2);

/** [b] with [margin] of its size added on each side. */
export function padBounds(b: Bounds, margin: number): Bounds {
  const dLat = (b.north - b.south) * margin;
  const dLon = (b.east - b.west) * margin;
  return {
    south: Math.max(b.south - dLat, -85),
    north: Math.min(b.north + dLat, 85),
    west: b.west - dLon,
    east: b.east + dLon,
  };
}

/** A box [radius] meters around [center]. */
export function boxAround(center: LatLng, radius: number): Bounds {
  const dLat = radius / 111_320;
  const dLon = radius / (111_320 * Math.cos(toRadians(center.lat)));
  return { south: center.lat - dLat, west: center.lon - dLon, north: center.lat + dLat, east: center.lon + dLon };
}

export function formatCoordinates(lat: number, lon: number): string {
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

export type Units = "Metric" | "Imperial";

/** Follows the units setting. */
export let distanceUnits: Units = "Metric";
export function setDistanceUnits(units: Units) {
  distanceUnits = units;
}

const number1 = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function formatDistance(meters: number): string {
  if (distanceUnits === "Imperial") {
    const miles = meters / 1609.344;
    if (miles < 0.1) return `${Math.max(Math.round((meters * 3.28084) / 50) * 50, 10)} ft`;
    if (miles < 10) return `${number1.format(miles)} mi`;
    return `${Math.round(miles)} mi`;
  }
  if (meters < 1000) return `${Math.round(meters / 10) * 10} m`;
  if (meters < 10_000) return `${number1.format(meters / 1000)} km`;
  return `${Math.round(meters / 1000)} km`;
}

export function formatDuration(seconds: number): string {
  const minutes = Math.max(Math.round(seconds / 60), 1);
  if (minutes < 60) return `${minutes} min`;
  if (minutes % 60 === 0) return `${minutes / 60} h`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** A clock time, as the browser's locale writes them. */
export const clock = (millis: number) => timeFormat.format(new Date(millis));

/** The browser's language, like "nl". */
export const language = (navigator.language || "en").split("-")[0].toLowerCase();

/** Slippy map tile of a spot at [z]. */
export function tileOf(lat: number, lon: number, z: number): [number, number] {
  const n = 1 << z;
  const x = clamp(Math.floor(((lon + 180) / 360) * n), 0, n - 1);
  const r = toRadians(clamp(lat, -85, 85));
  const y = clamp(Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n), 0, n - 1);
  return [x, y];
}

/** Lowercase, without accents. */
export function stripAccents(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "");
}

/** Levenshtein distance, or [max] + 1 once it's clearly more than [max]. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  let current = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    current[0] = i;
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, current[j]);
    }
    if (rowMin > max) return max + 1;
    [previous, current] = [current, previous];
  }
  return previous[b.length];
}

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new DOMException("Aborted", "AbortError"));
    });
  });

export const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/** Distinct by a key, keeping the first. */
export function distinctBy<T>(items: T[], key: (t: T) => unknown): T[] {
  const seen = new Set<string>();
  return items.filter((t) => {
    const k = JSON.stringify(key(t));
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
