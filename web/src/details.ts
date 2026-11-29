import { distanceKm, isAbort, language, ll, metersBetween, type Bounds, type LatLng } from "./geo";
import { httpJson } from "./http";
import type { Place } from "./places";
import type { PlaceKind } from "./placeKinds";

/** Opening hours, phone and website of a place, from OpenStreetMap. */
export interface PlaceDetails {
  openingHours: string | null;
  phone: string | null;
  website: string | null;
  /** Links to its Wikipedia article, like `nl:Domtoren`, or its Wikidata item. */
  wikipedia: string | null;
  wikidata: string | null;
}

const isEmpty = (d: PlaceDetails) => !d.openingHours && !d.phone && !d.website && !d.wikipedia && !d.wikidata;

function fromTags(tags: Record<string, string>): PlaceDetails | null {
  const tag = (...keys: string[]) => keys.map((k) => tags[k]?.trim()).find((v) => v) ?? null;
  const d: PlaceDetails = {
    openingHours: tag("opening_hours"),
    phone: tag("phone", "contact:phone")?.split(";")[0].trim() ?? null,
    website: tag("website", "contact:website", "url")?.split(";")[0].trim() ?? null,
    wikipedia: tag("wikipedia"),
    wikidata: tag("wikidata"),
  };
  return isEmpty(d) ? null : d;
}

const box = (b: Bounds) => `${b.south},${b.west},${b.north},${b.east}`;

/**
 * Raw OpenStreetMap data from the public Overpass API (https://overpass-api.de), for what the
 * geocoders don't return: everything of one kind in view, and a place's opening hours.
 */
export const Overpass = {
  // The main server is often at capacity; the others are public mirrors with the same API.
  SERVERS: [
    "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
  ],

  /** Runs [query] on the first server that answers. */
  async run(query: string, signal?: AbortSignal): Promise<any> {
    let failure: unknown = new Error("No Overpass server");
    for (const server of this.SERVERS) {
      try {
        // Busy servers can take half a minute; giving up sooner means never getting an answer.
        return await httpJson(`${server}?data=${encodeURIComponent(query)}`, 45_000, signal);
      } catch (e) {
        if (isAbort(e)) throw e;
        failure = e;
      }
    }
    throw failure;
  },

  /** Places of [kind] within [bounds], at most [limit]. */
  async find(kind: PlaceKind, bounds: Bounds, limit = 80, signal?: AbortSignal): Promise<Place[]> {
    const name = kind.needsName ? '["name"]' : "";
    const answer = await this.run(`[out:json][timeout:20];nwr["${kind.key}"="${kind.value}"]${name}(${box(bounds)});out center tags ${limit};`, signal);
    return places(answer, () => kind);
  },

  /** Places of any of [kinds] within [bounds], at most [limit] in all, named or not. */
  async findAny(kinds: PlaceKind[], bounds: Bounds, limit = 400, signal?: AbortSignal): Promise<Place[]> {
    const parts = kinds.map((k) => `nwr["${k.key}"="${k.value}"](${box(bounds)});`).join("");
    const answer = await this.run(`[out:json][timeout:20];(${parts});out center tags ${limit};`, signal);
    return places(answer, (tags) => kinds.find((k) => tags[k.key] === k.value) ?? null);
  },

  /** Places of [kind] within [radius] meters of the line through [path], at most [limit]. */
  async alongPath(kind: PlaceKind, path: LatLng[], radius: number, limit = 120, signal?: AbortSignal): Promise<Place[]> {
    const line = path.map((p) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`).join(",");
    const name = kind.needsName ? '["name"]' : "";
    const answer = await this.run(`[out:json][timeout:25];nwr["${kind.key}"="${kind.value}"]${name}(around:${radius},${line});out center tags ${limit};`, signal);
    return places(answer, () => kind);
  },

  /** Details of the OpenStreetMap feature named like [place] closest to it, if there is one. */
  async details(p: Place, signal?: AbortSignal): Promise<PlaceDetails | null> {
    const name = p.name.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const answer = await this.run(`[out:json][timeout:10];nwr(around:60,${p.lat},${p.lon})["name"="${name}"];out tags 1;`, signal);
    const tags = answer?.elements?.[0]?.tags;
    return tags ? fromTags(tags) : null;
  },
};

function places(answer: any, kindOf: (tags: Record<string, string>) => PlaceKind | null): Place[] {
  const out: Place[] = [];
  for (const e of answer?.elements ?? []) {
    const tags = e.tags;
    if (!tags) continue;
    const kind = kindOf(tags);
    if (!kind) continue;
    const lat = e.lat ?? e.center?.lat;
    const lon = e.lon ?? e.center?.lon;
    if (lat == null || lon == null) continue;
    out.push({
      name: tags.name || tags.brand || kind.label.replace(/s$/, ""),
      subtitle: [[tags["addr:street"], tags["addr:housenumber"]].filter((t) => t).join(" "), tags["addr:city"]].filter((t) => t).join(", "),
      lat,
      lon,
      type: kind.value,
      key: kind.key,
    });
  }
  return out;
}

/**
 * Place details from Nominatim (https://nominatim.openstreetmap.org), OpenStreetMap's own
 * search: it answers in a fraction of a second with the same tags Overpass has. Its usage
 * policy allows about one request a second, which looking up the place on screen stays under.
 */
export const Nominatim = {
  async details(p: Place, signal?: AbortSignal): Promise<PlaceDetails | null> {
    // Look for the name in a small box around the place, and take the closest match.
    const d = 0.002;
    const url =
      "https://nominatim.openstreetmap.org/search?format=jsonv2&extratags=1&limit=5&bounded=1" +
      `&q=${encodeURIComponent(p.name)}&viewbox=${p.lon - d * 1.5},${p.lat + d},${p.lon + d * 1.5},${p.lat - d}`;
    const results: any[] = await httpJson(url, 15_000, signal);
    const match = results.sort((a, b) => distanceKm(p.lat, p.lon, +a.lat, +a.lon) - distanceKm(p.lat, p.lon, +b.lat, +b.lon))[0];
    return match?.extratags ? fromTags(match.extratags) : null;
  },
};

/** Whether a place is open, and when that changes, as far as [OpeningHours] could tell. */
export interface OpenState {
  open: boolean;
  text: string;
}

const DAY_NAMES = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const pad = (n: number) => String(n).padStart(2, "0");
const hhmm = (m: number) => `${pad(Math.floor((m % 1440) / 60))}:${pad(m % 60)}`;
const shortDay = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const longDay = new Intl.DateTimeFormat(undefined, { weekday: "long" });
/** A Monday, for the names of the days. */
const MONDAY = new Date(2024, 0, 1);
export const dayName = (index: number, long = true) =>
  (long ? longDay : shortDay).format(new Date(MONDAY.getFullYear(), MONDAY.getMonth(), MONDAY.getDate() + index));

/**
 * Reads the common forms of OpenStreetMap's opening_hours, like "Mo-Fr 09:00-18:00; Sa
 * 10:00-17:00; Su off" or "24/7". Anything fancier (holidays, months, week numbers) gives null,
 * and the raw text is shown instead.
 */
export const OpeningHours = {
  /** Minutes it's open, per weekday from Monday, as [start, end) pairs. */
  parse(text: string): [number, number][][] | null {
    const spec = text.trim();
    if (spec === "24/7") return Array.from({ length: 7 }, () => [[0, 1440]]);
    const week: [number, number][][] = Array.from({ length: 7 }, () => []);
    for (const rule of spec.split(";").map((r) => r.trim()).filter((r) => r)) {
      const match = /^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?,?)+)?\s*(.*)$/.exec(rule);
      if (!match) return null;
      const daysPart = match[1] ?? "";
      const timesPart = match[2].trim();
      let days: number[];
      if (!daysPart) days = [0, 1, 2, 3, 4, 5, 6];
      else {
        days = [];
        for (const d of daysPart.split(",").filter((d) => d)) {
          const ends = d.split("-").map((n) => DAY_NAMES.indexOf(n));
          if (ends.some((e) => e < 0)) return null;
          if (ends.length === 1) days.push(ends[0]);
          else {
            // Ranges can wrap round the week, like Sa-Mo.
            let day = ends[0];
            days.push(day);
            while (day !== ends[1]) {
              day = (day + 1) % 7;
              days.push(day);
            }
          }
        }
      }
      let ranges: [number, number][];
      if (timesPart === "off" || timesPart === "closed") ranges = [];
      else if (!timesPart || timesPart === "24/7") ranges = [[0, 1440]];
      else {
        ranges = [];
        for (const span of timesPart.split(",")) {
          const ends = span.trim().split("-");
          if (ends.length !== 2) return null;
          const from = minutes(ends[0]);
          const to = minutes(ends[1]);
          if (from == null || to == null) return null;
          // Past midnight, like 18:00-02:00, runs on into the next day.
          ranges.push([from, to <= from ? to + 1440 : to]);
        }
      }
      // A later rule replaces earlier ones for the days it names.
      for (const d of days) week[d] = ranges;
    }
    return week;
  },

  /** The hours for each day, Monday first, like "07:00–22:00" or "Closed"; null if unreadable. */
  week(text: string): string[] | null {
    return (
      this.parse(text)?.map((ranges) => {
        if (!ranges.length) return "Closed";
        if (ranges.length === 1 && ranges[0][0] === 0 && ranges[0][1] >= 1440) return "Open 24 hours";
        return ranges.map(([a, b]) => `${hhmm(a)}–${hhmm(b)}`).join(", ");
      }) ?? null
    );
  },

  state(text: string, now = new Date()): OpenState | null {
    const week = this.parse(text);
    if (!week) return null;
    // Every open stretch in minutes from this Monday, also for next week, to look ahead.
    const spans: [number, number][] = [];
    for (let d = 0; d < 14; d++) for (const [a, b] of week[d % 7]) spans.push([a + d * 1440, b + d * 1440]);
    spans.sort((a, b) => a[0] - b[0]);
    const today = (now.getDay() + 6) % 7;
    const minute = today * 1440 + now.getHours() * 60 + now.getMinutes();
    const current = spans.find(([a, b]) => minute >= a && minute < b);
    const day = (m: number) => {
      const d = Math.floor(m / 1440) - today;
      if (d === 0) return "";
      if (d === 1) return " tomorrow";
      return ` ${dayName(Math.floor(m / 1440) % 7, false)}`;
    };
    if (current) {
      // Back-to-back stretches (like up to midnight and on from it) count as one.
      let end = current[1];
      for (;;) {
        const next = spans.find(([a]) => a === end);
        if (!next) break;
        end = next[1];
      }
      return end - minute >= 7 * 1440 ? { open: true, text: "Open 24 hours" } : { open: true, text: `Open · closes ${hhmm(end)}${day(end)}` };
    }
    const next = spans.find(([a]) => a > minute);
    return next ? { open: false, text: `Closed · opens ${hhmm(next[0])}${day(next[0])}` } : { open: false, text: "Closed" };
  },
};

function minutes(time: string): number | null {
  const parts = time.trim().split(":");
  if (parts.length !== 2) return null;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  return Number.isInteger(h) && Number.isInteger(m) ? h * 60 + m : null;
}

/** The opening of a Wikipedia article about a place, with its picture. */
export interface WikiSummary {
  title: string;
  extract: string;
  imageUrl: string | null;
  url: string;
}

/**
 * Short descriptions of sights and landmarks from Wikipedia, in the browser's language where
 * there's an article in it, else in English. Text under CC BY-SA, credited on the card.
 */
export const Wikipedia = {
  languages: [...new Set([language, "en"])],

  /** From OpenStreetMap's links to the article: `wikipedia=nl:Domtoren` or `wikidata=Q123`. */
  async forTags(wikipedia: string | null, wikidata: string | null, signal?: AbortSignal): Promise<WikiSummary | null> {
    if (wikidata) {
      const sites = this.languages.map((l) => `${l}wiki`).join("|");
      const json: any = await httpJson(
        `https://www.wikidata.org/w/api.php?action=wbgetentities&props=sitelinks&format=json&origin=*&ids=${encodeURIComponent(wikidata)}&sitefilter=${encodeURIComponent(sites)}`,
        15_000,
        signal,
      );
      const links = json?.entities?.[wikidata]?.sitelinks;
      for (const lang of this.languages) {
        const title = links?.[`${lang}wiki`]?.title;
        if (!title) continue;
        const s = await this.summary(lang, title, signal);
        if (s) return s;
      }
    }
    if (wikipedia?.includes(":")) {
      const at = wikipedia.indexOf(":");
      return this.summary(wikipedia.slice(0, at), wikipedia.slice(at + 1), signal);
    }
    return null;
  },

  /**
   * For places OpenStreetMap doesn't link: an article about something within 150 m whose title
   * is the place's name, ignoring a qualifier like "Domtoren (Utrecht)".
   */
  async nearby(p: Place, signal?: AbortSignal): Promise<WikiSummary | null> {
    const name = p.name.toLowerCase();
    if (name.length < 4) return null;
    for (const lang of this.languages) {
      const json: any = await httpJson(
        `https://${lang}.wikipedia.org/w/api.php?action=query&list=geosearch&format=json&origin=*&gscoord=${p.lat}%7C${p.lon}&gsradius=150&gslimit=20`,
        15_000,
        signal,
      );
      for (const r of json?.query?.geosearch ?? []) {
        const title: string = r.title ?? "";
        if (title.split(" (")[0].toLowerCase() === name) return this.summary(lang, title, signal);
      }
    }
    return null;
  },

  /**
   * Articles about places in [area], in the browser's language, as places named like the
   * article without its qualifier (so [nearby] finds it again when one is opened).
   */
  async inArea(area: Bounds, signal?: AbortSignal): Promise<Place[]> {
    const center = ll((area.north + area.south) / 2, (area.east + area.west) / 2);
    // The API looks at most 10 km around a point.
    const radius = Math.min(Math.max(Math.round(metersBetween(center, ll(area.north, area.east))), 10), 10_000);
    const json: any = await httpJson(
      `https://${this.languages[0]}.wikipedia.org/w/api.php?action=query&list=geosearch&format=json&origin=*&gscoord=${center.lat}%7C${center.lon}&gsradius=${radius}&gslimit=150`,
      15_000,
      signal,
    );
    return (json?.query?.geosearch ?? []).map((r: any) => ({ name: String(r.title ?? "").split(" (")[0], subtitle: "Wikipedia", lat: r.lat, lon: r.lon }));
  },

  async summary(lang: string, title: string, signal?: AbortSignal): Promise<WikiSummary | null> {
    const path = encodeURIComponent(title.replace(/ /g, "_"));
    const json: any = await httpJson(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${path}`, 15_000, signal);
    if (json?.type === "disambiguation" || !json?.extract?.trim()) return null;
    return {
      title: json.title ?? title,
      extract: json.extract,
      imageUrl: json.thumbnail?.source || null,
      url: json.content_urls?.mobile?.page ?? `https://${lang}.wikipedia.org/wiki/${path}`,
    };
  },
};
