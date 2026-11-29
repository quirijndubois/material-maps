/** What a link the app was opened with points at. */
export type MapLink =
  | { kind: "At"; lat: number; lon: number; label: string | null; zoom: number | null }
  | { kind: "Search"; query: string };

// geo:0,0?q=52.1,5.1(Label)
const LAT_LON = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/;
const LAT_LON_LABEL = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*(?:\((.*)\))?\s*$/;
// .../maps/place/Name/@52.1,5.1,17z or .../maps/@52.1,5.1,17z
const GOOGLE_AT = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?)z)?/;
// openstreetmap.org/#map=17/52.1/5.1
const OSM_MAP = /map=(\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/;

const decode = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
};

export function parseMapLink(link: string): MapLink | null {
  const text = link.trim();
  if (/^geo:/i.test(text)) return parseGeo(text.slice(4));
  if (/^https?:\/\//i.test(text)) {
    try {
      return parseWeb(new URL(text));
    } catch {
      return null;
    }
  }
  return null;
}

/** geo:lat,lon, geo:lat,lon?z=17, geo:0,0?q=lat,lon(label) or geo:0,0?q=an address. */
function parseGeo(rest: string): MapLink | null {
  const [position, query = ""] = rest.split(/\?(.*)/s);
  const params = new Map(
    query
      .split("&")
      .filter((p) => p)
      .map((p) => {
        const at = p.indexOf("=");
        return at < 0 ? [decode(p), ""] : [decode(p.slice(0, at)), decode(p.slice(at + 1))];
      }),
  );
  const zoom = params.has("z") ? Number(params.get("z")) || null : null;
  const q = params.get("q")?.trim();
  if (q) {
    const m = LAT_LON_LABEL.exec(q);
    if (m) return { kind: "At", lat: +m[1], lon: +m[2], label: m[3]?.trim() || null, zoom };
    return { kind: "Search", query: q };
  }
  const m = LAT_LON.exec(position);
  if (!m) return null;
  const lat = +m[1];
  const lon = +m[2];
  return lat === 0 && lon === 0 ? null : { kind: "At", lat, lon, label: null, zoom };
}

function parseWeb(url: URL): MapLink | null {
  const host = url.hostname;
  if (host.endsWith("openstreetmap.org") || host === "osm.org") {
    const lat = Number(url.searchParams.get("mlat"));
    const lon = Number(url.searchParams.get("mlon"));
    const map = OSM_MAP.exec(url.hash) ?? OSM_MAP.exec(url.href);
    if (url.searchParams.has("mlat") && url.searchParams.has("mlon") && !isNaN(lat) && !isNaN(lon)) {
      return { kind: "At", lat, lon, label: null, zoom: map ? Number(map[1]) : null };
    }
    if (map) return { kind: "At", lat: +map[2], lon: +map[3], label: null, zoom: +map[1] };
    const query = url.searchParams.get("query");
    return query?.trim() ? { kind: "Search", query } : null;
  }
  // Google Maps
  const q = url.searchParams.get("q") ?? url.searchParams.get("query") ?? url.searchParams.get("destination");
  if (q?.trim()) {
    const m = LAT_LON_LABEL.exec(q);
    if (m) return { kind: "At", lat: +m[1], lon: +m[2], label: null, zoom: null };
    return { kind: "Search", query: q };
  }
  const segments = url.pathname.split("/").filter((s) => s).map(decode);
  const placeAt = segments.indexOf("place");
  const name = placeAt >= 0 ? segments[placeAt + 1] ?? null : null;
  const at = GOOGLE_AT.exec(url.pathname);
  if (at) return { kind: "At", lat: +at[1], lon: +at[2], label: name, zoom: at[3] ? +at[3] : null };
  if (name) return { kind: "Search", query: name };
  const searchAt = segments.indexOf("search");
  if (searchAt >= 0 && segments[searchAt + 1]) return { kind: "Search", query: segments[searchAt + 1] };
  return null;
}
