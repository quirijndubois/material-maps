import { clamp, distanceKm, editDistance, formatCoordinates, isAbort, language, type LatLng } from "./geo";
import { httpJson } from "./http";
import type { Place } from "./places";
import { Transitous, type SearchHit } from "./transit";

/**
 * Search and reverse geocoding with Photon (https://photon.komoot.io), which is built on
 * OpenStreetMap data and allows search-as-you-type.
 */
export const Photon = {
  BASE: "https://photon.komoot.io",
  // Photon only knows a few languages and rejects the rest; without one it gives local names.
  lang: ["en", "de", "fr"].includes(language) ? language : null,

  async search(query: string, near: LatLng | null, zoom: number | null, signal?: AbortSignal): Promise<SearchHit[]> {
    let url = `${this.BASE}/api/?limit=12&q=${encodeURIComponent(query.trim())}`;
    if (near) {
      url += `&lat=${near.lat}&lon=${near.lon}`;
      // Zoomed out, the bias should cover a wider area.
      if (zoom != null) url += `&zoom=${clamp(Math.round(zoom), 4, 18)}`;
    }
    if (this.lang) url += `&lang=${this.lang}`;
    return parsePhoton(await httpJson(url, 15_000, signal)).map(([p, context], k) => ({ place: p, context, rank: k, fromPhoton: true }));
  },

  async reverse(lat: number, lon: number, signal?: AbortSignal): Promise<Place | null> {
    return parsePhoton(await httpJson(`${this.BASE}/reverse?lat=${lat}&lon=${lon}`, 15_000, signal))[0]?.[0] ?? null;
  },
};

/** Each place with the address and areas around it, for ranking. */
function parsePhoton(json: any): [Place, string][] {
  const out: [Place, string][] = [];
  for (const feature of json?.features ?? []) {
    const coords = feature?.geometry?.coordinates;
    if (!coords) continue;
    const props = feature.properties ?? {};
    const prop = (k: string): string | null => (props[k] != null && String(props[k]).trim() ? String(props[k]) : null);
    const street = [prop("street"), prop("housenumber")].filter((p) => p).join(" ") || null;
    const city = prop("city") ?? prop("town") ?? prop("village") ?? prop("district");
    const name = prop("name") ?? street ?? city;
    if (!name) continue;
    const locality = [prop("postcode"), city].filter((p) => p).join(" ") || null;
    const subtitle = [street !== name ? street : null, locality !== name ? locality : null, prop("country") !== name ? prop("country") : null]
      .filter((p) => p)
      .join(", ");
    const value = prop("osm_value");
    const context = ["street", "housenumber", "postcode", "city", "town", "village", "district", "county", "state", "country"]
      .map(prop)
      .filter((p) => p)
      .join(" ");
    out.push([{ name, subtitle, lat: coords[1], lon: coords[0], type: value !== "yes" ? value : null, key: prop("osm_key") }, context]);
  }
  return out;
}

/** How long to wait for Photon once Transitous has answered. */
const PHOTON_WAIT = 2500;
const MAX_RESULTS = 25;
const COORDINATES = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;

/**
 * Place search for the search bar and dropped pins. Transitous (MOTIS, built on OSM) answers in
 * ~150 ms and also knows transit stops, but has no idea what's famous: "Colosseum" finds car
 * parks named after it before the one in Rome. Photon does know (it ranks by Wikipedia
 * importance) but takes a second or two, so it's asked at the same time and its answers are
 * merged in when they come. Both are then ranked here, by how well the words match, how
 * important a place is and how far away it is.
 */
export const Geocoder = {
  cache: new Map<string, Place[]>(),

  cacheKey(query: string, near: LatLng | null) {
    // Round the bias point to roughly a kilometre so small pans still hit the cache.
    const round = (v?: number) => (v == null ? "" : Math.round(v * 100));
    return `${query.trim().toLowerCase()}|${round(near?.lat)}|${round(near?.lon)}`;
  },

  cached(query: string, near: LatLng | null): Place[] | undefined {
    return this.cache.get(this.cacheKey(query, near));
  },

  /**
   * Places matching [query], best first. [early] gets the quick answer from Transitous alone
   * while Photon is still on its way; the return value has both.
   */
  async search(query: string, near: LatLng | null, zoom: number | null, early: (places: Place[]) => void = () => {}, signal?: AbortSignal): Promise<Place[]> {
    const m = COORDINATES.exec(query);
    if (m) {
      const lat = Number(m[1]);
      const lon = Number(m[2]);
      if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) return [{ name: "Coordinates", subtitle: formatCoordinates(lat, lon), lat, lon }];
    }
    const q = query.trim();
    const rank = (hits: SearchHit[]) => SearchRanking.rank(q, hits, near, zoom).slice(0, MAX_RESULTS);
    // Too short to say anything Photon could add. Its answer isn't tied to this search's
    // signal: a later keystroke shouldn't throw away an answer that's nearly there.
    const photonAbort = new AbortController();
    const photon = q.length < 3 ? null : Photon.search(q, near, zoom, photonAbort.signal).catch(() => null);
    let fast: SearchHit[] | null = null;
    try {
      fast = await searchTransitous(q, near, signal);
    } catch (e) {
      if (isAbort(e)) {
        photonAbort.abort();
        throw e;
      }
    }
    if (fast && photon) early(rank(fast));
    let slow: SearchHit[] | null = null;
    if (photon) {
      slow = fast == null ? await photon : await Promise.race([photon, new Promise<null>((r) => setTimeout(() => r(null), PHOTON_WAIT))]);
    }
    photonAbort.abort();
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (fast == null && slow == null) throw new Error("Search failed");
    const places = rank([...(fast ?? []), ...(slow ?? [])]);
    this.cache.set(this.cacheKey(query, near), places);
    if (this.cache.size > 64) this.cache.delete(this.cache.keys().next().value!);
    return places;
  },

  async reverse(lat: number, lon: number, signal?: AbortSignal): Promise<Place | null> {
    try {
      return await Transitous.reverseGeocode(lat, lon, signal);
    } catch (e) {
      if (isAbort(e)) throw e;
      return Photon.reverse(lat, lon, signal);
    }
  },
};

/**
 * Two searches at once: a strongly local one, so "albert" finds every Albert Heijn around, and
 * a broad one, so "utrecht" still finds the city from Amsterdam.
 */
async function searchTransitous(query: string, near: LatLng | null, signal?: AbortSignal): Promise<SearchHit[]> {
  if (!near) return Transitous.geocode(query, null, 5, 12, signal);
  const [nearby, broad] = await Promise.all([Transitous.geocode(query, near, 20, 30, signal), Transitous.geocode(query, near, 5, 12, signal)]);
  return [...nearby, ...broad];
}

/**
 * Orders search results from both services as one list. Each gets a score from three things:
 * - the words: every word typed should be found in the name, or in the address or town around
 *   it ("Mozartstraat 22 Haarlem"); the last word may still be half typed, and small typos are
 *   forgiven. Words left over count against a result.
 * - importance: cities, landmarks and stations over shops, and whatever Photon puts first when
 *   it's a landmark, since Photon knows what's famous.
 * - distance, which counts less the more important a place is, and much less when the query
 *   itself names the town.
 */
export const SearchRanking = {
  rank(query: string, hits: SearchHit[], near: LatLng | null, zoom: number | null): Place[] {
    const typed = words(query);
    if (!typed.length) return hits.map((h) => h.place);
    // Zoomed out to a whole country, where the map happens to be centered says little.
    const zoomFactor = zoom != null ? clamp((zoom - 3) / 9, 0.3, 1) : 1;
    const ranked = hits
      .map((h) => [h, score(typed, h, near, zoomFactor)] as const)
      .sort((a, b) => b[1] - a[1])
      .map(([h]) => h.place);
    // One building often comes back several times (entrances, or once from each service), but
    // branches of a chain further apart are all worth showing.
    const kept: Place[] = [];
    for (const p of ranked) {
      const key = words(p.name).join(" ");
      if (!kept.some((it) => words(it.name).join(" ") === key && distanceKm(it.lat, it.lon, p.lat, p.lon) < 0.3)) kept.push(p);
    }
    return kept;
  },
};

const TOWNS: Record<string, number> = {
  country: 0.6, city: 0.5, place: 0.5, place_capital: 0.5, town: 0.4,
  state: 0.3, municipality: 0.3, village: 0.2, suburb: 0.15,
};
const LANDMARKS = new Set([
  "monument", "memorial", "attraction", "museum", "castle", "tower", "tower_freestanding", "viewpoint",
  "zoo", "theme_park", "stadium", "cathedral", "palace", "park", "square", "station", "train_station",
  "aerodrome", "airport", "university", "bridge", "theatre", "arts_centre",
]);

function score(typed: string[], hit: SearchHit, near: LatLng | null, zoomFactor: number): number {
  const p = hit.place;
  let [text, located] = textScore(typed, words(p.name), words(hit.context));
  // Photon also matches names in other languages ("Tour Eiffel" for "eiffel tower") and
  // alternative names, which aren't in what it sends back; trust its order a little.
  if (hit.fromPhoton) text = Math.max(text, 0.9 - 0.08 * hit.rank);
  const baseImportance = importance(p);
  let imp = baseImportance;
  let distanceWeight = 0.15 * (1 - 1.4 * Math.min(imp, 0.5));
  if (located) distanceWeight *= 0.3;
  // A city or landmark that's only half matched shouldn't push past a good match.
  if (text < 1) imp /= 2;
  if (hit.fromPhoton && hit.rank === 0 && (LANDMARKS.has(p.type ?? "") || baseImportance >= 0.4)) {
    imp += 0.35;
    distanceWeight /= 2;
  }
  const km = near ? distanceKm(near.lat, near.lon, p.lat, p.lon) : 0;
  return text + imp - distanceWeight * zoomFactor * Math.log(1 + km / 2);
}

/**
 * How well [typed] matches a name and what's around it: about 1 when every word is found, 1.3
 * for the exact name, less for prefixes, typos and leftovers. Also whether a word was found
 * only around the name, like the town in "Mozartstraat 22 Haarlem".
 */
function textScore(typed: string[], name: string[], context: string[]): [number, boolean] {
  if (!name.length) return [0, false];
  const typedJoined = typed.join("");
  const nameJoined = name.join("");
  // Ignoring spaces, so "eiffeltower" is "Eiffel Tower".
  if (typedJoined === nameJoined) return [1.3, false];
  let total = 0;
  let missing = 0;
  let located = false;
  typed.forEach((word, k) => {
    const typing = k === typed.length - 1;
    const inName = Math.max(...name.map((w) => wordMatch(word, w, typing)));
    // A half-typed town shouldn't count as much: "haarlem" isn't "Haarlemmermeer".
    const inContext = context.length ? Math.max(...context.map((w) => { const m = wordMatch(word, w, typing); return m === 1 ? 0.95 : m * 0.7; })) : 0;
    if (inContext > inName) located = true;
    const best = Math.max(inName, inContext);
    total += best;
    if (best === 0) missing++;
  });
  // How much of the name the query accounts for: "Leidseplein" is a better answer to
  // "leidseplein" than "Fietsenstalling Leidseplein" is.
  const covered = name.filter((w) => typed.some((t, k) => wordMatch(t, w, k === typed.length - 1) > 0)).length;
  let s = (total / typed.length) * (0.7 + (0.3 * covered) / name.length);
  // Typing the start of a name, spaces or not.
  if (typedJoined.length >= 3 && nameJoined.startsWith(typedJoined)) s = Math.max(s, 0.85 + (0.15 * typedJoined.length) / nameJoined.length);
  return [s - (0.8 * missing) / typed.length, located];
}

function wordMatch(typed: string, word: string, typing: boolean): number {
  if (typed === word) return 1;
  if (typing && word.startsWith(typed)) return 0.9;
  if (typed.length >= 4 && word.startsWith(typed)) return 0.75;
  if (typed.length >= 5 && word.length >= 5) {
    const d = editDistance(typed, word, 2);
    if (d === 1) return 0.6;
    if (d === 2) return typed.length >= 8 ? 0.5 : 0;
  }
  return 0;
}

function importance(p: Place): number {
  if (p.key === "public_transport") return p.type === "station" ? 0.15 : 0.05;
  if (p.key == null || p.key === "place") return TOWNS[p.type ?? ""] ?? (LANDMARKS.has(p.type ?? "") ? 0.2 : 0);
  return LANDMARKS.has(p.type ?? "") ? 0.2 : 0;
}

/** Lowercase words without accents, so "Bijlmer ArenA" and "bijlmer arena" match. */
export const words = (text: string) =>
  text.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "").split(/[^\p{L}\p{N}]+/u).filter((w) => w);

/** Orders search results for the list under the map. */
export const ResultRanking = {
  /**
   * Close by and well known first. Distance counts on the scale of the results themselves (a few
   * hundred meters for cafés in town, kilometers for hospitals), so a famous place a bit further
   * away can beat an unknown one next door, but not one across town. The search's own order,
   * how well each matched what was typed, breaks ties.
   */
  recommended(places: Place[], from: LatLng | null): Place[] {
    if (!from) return places.map((p, k) => [p, (p.prominence ?? 0) - k * 1e-4] as const).sort((a, b) => b[1] - a[1]).map(([p]) => p);
    const km = places.map((p) => distanceKm(from.lat, from.lon, p.lat, p.lon));
    const scale = Math.max([...km].sort((a, b) => a - b)[Math.floor(km.length / 2)] ?? 0, 0.3);
    return places
      .map((p, k) => {
        const near = 1 / (1 + km[k] / scale);
        const match = 1 - k / places.length;
        return [p, 0.6 * near + 0.3 * (p.prominence ?? 0) + 0.1 * match] as const;
      })
      .sort((a, b) => b[1] - a[1])
      .map(([p]) => p);
  },

  nearest: (places: Place[], from: LatLng | null): Place[] =>
    from ? [...places].sort((a, b) => distanceKm(from.lat, from.lon, a.lat, a.lon) - distanceKm(from.lat, from.lon, b.lat, b.lon)) : places,
};
