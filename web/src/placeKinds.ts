import { editDistance, language } from "./geo";
import { i } from "./icons";

/**
 * A kind of place, as OpenStreetMap tags it ([key]=[value]): what "supermarket" or "dentist"
 * means, so a search for one can show every one nearby. [subclasses] are the values the map's
 * own points of interest use for it.
 */
export interface PlaceKind {
  label: string;
  key: string;
  value: string;
  subclasses: string[];
  /** Leave out places without a name, for kinds where those are mostly noise. */
  needsName: boolean;
}

/** Kinds of places to look for on the map, as quick buttons and stops on the way. */
export interface Category {
  id: string;
  label: string;
  icon: string;
  kind: PlaceKind;
}

const category = (id: string, label: string, icon: string, key: string, value: string, subclasses = [value], needsName = true): Category => ({
  id,
  label,
  icon,
  kind: { label, key, value, subclasses, needsName },
});

export const CATEGORIES: Category[] = [
  category("Restaurants", "Restaurants", i("restaurant"), "amenity", "restaurant"),
  category("Cafes", "Cafés", i("local_cafe"), "amenity", "cafe"),
  category("Groceries", "Groceries", i("grocery"), "shop", "supermarket", ["supermarket", "convenience", "greengrocer"]),
  category("Fuel", "Fuel", i("local_gas_station"), "amenity", "fuel", ["fuel"], false),
  category("Charging", "Charging", i("ev_station"), "amenity", "charging_station", ["charging_station"], false),
  category("Parking", "Parking", i("local_parking"), "amenity", "parking", ["parking"], false),
  category("Pharmacy", "Pharmacy", i("local_pharmacy"), "amenity", "pharmacy"),
  category("Bars", "Bars", i("local_bar"), "amenity", "bar", ["bar", "pub", "biergarten"]),
  category("FastFood", "Fast food", i("fastfood"), "amenity", "fast_food"),
  category("Bakeries", "Bakeries", i("bakery_dining"), "shop", "bakery"),
  category("Hotels", "Hotels", i("hotel"), "tourism", "hotel", ["hotel", "hostel", "guest_house", "motel"]),
  category("Atms", "ATMs", i("local_atm"), "amenity", "atm", ["atm"], false),
  category("Toilets", "Toilets", i("wc"), "amenity", "toilets", ["toilets"], false),
  category("Hospitals", "Hospitals", i("local_hospital"), "amenity", "hospital"),
  category("BikeParking", "Bike parking", i("pedal_bike"), "amenity", "bicycle_parking", ["bicycle_parking"], false),
];

export const categoryById = (id: string) => CATEGORIES.find((c) => c.id === id);

export function kindIcon(kind: PlaceKind): string {
  const c = CATEGORIES.find((c) => c.kind.value === kind.value);
  if (c) return c.icon;
  switch (kind.key) {
    case "shop": return i("storefront");
    case "tourism": return i("attractions");
    case "leisure": return i("park");
    case "healthcare":
    case "emergency": return i("local_hospital");
    case "sport": return i("sports_soccer");
    case "craft": return i("handyman");
    case "office": return i("business_center");
    case "public_transport":
    case "railway": return i("train");
    case "aeroway": return i("flight");
    case "historic": return i("museum");
    case "natural": return i("landscape");
    default: return i("location_on");
  }
}

/** [phrases] are a kind's names and terms, with how much a match on each counts. */
interface Entry {
  key: string;
  value: string;
  names: Record<string, string>;
  phrases: [string, number][];
}

/** Sure enough that pressing search should show these places rather than names. */
export const SURE = 0.85;
const TERM = 0.92;

/** Words that say where or which, not what: "supermarket near me", "dichtstbijzijnde apotheek". */
const FILLER = new Set([
  "near", "nearby", "me", "around", "closest", "nearest", "here", "find", "a", "an", "the", "in", "my", "area", "local",
  "dichtbij", "buurt", "de", "het", "een", "bij", "mij", "dichtstbijzijnde", "zoek", "hier", "omgeving",
  "nahe", "der", "die", "das", "nachste", "naechste", "umgebung",
  "pres", "proche", "plus", "le", "la", "les", "moi",
  "cerca", "mas", "el", "los", "las",
  "vicino", "piu", "il",
]);

const normalize = (text: string) =>
  text.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * Understands searches for kinds of places, in several languages and with typos:
 * "supermarkets", "supermarkt", "supermarked" and "grocery store" all mean shop=supermarket.
 * The vocabulary is the iD editor's: names and search terms for each kind, built into
 * place_kinds.json by scripts/place_kinds.py.
 */
export const PlaceKinds = {
  entries: null as Entry[] | null,
  /** How many kinds share a phrase: "shop" says less than "supermarket". */
  shared: new Map<string, number>(),
  loading: null as Promise<void> | null,

  load(): Promise<void> {
    this.loading ??= (async () => {
      const json: any[] = await (await fetch(new URL("place_kinds.json", document.baseURI))).json();
      const own = new Set(["en", language]);
      const list: Entry[] = json.map((o) => {
        const names: Record<string, string> = o.n;
        const phrases: [string, number][] = [];
        // Names in the user's own language and English say more than names elsewhere: in
        // Dutch, a "café" is a pub.
        for (const [lang, name] of Object.entries(names)) phrases.push([normalize(name), own.has(lang) ? 1 : 0.97]);
        for (const terms of Object.values((o.t ?? {}) as Record<string, string[]>)) for (const t of terms) phrases.push([normalize(t), TERM]);
        const seen = new Set<string>();
        const kept = phrases
          .filter((p) => p[0].length >= 2)
          .sort((a, b) => b[1] - a[1])
          .filter((p) => (seen.has(p[0]) ? false : (seen.add(p[0]), true)));
        return { key: o.k, value: o.v, names, phrases: kept };
      });
      const shared = new Map<string, number>();
      for (const e of list) for (const p of new Set(e.phrases.map((p) => p[0]))) shared.set(p, (shared.get(p) ?? 0) + 1);
      this.shared = shared;
      this.entries = list;
    })();
    return this.loading;
  },

  /** Kinds of places [query] could mean, best first, with how sure that is (0 to 1). */
  match(query: string): [PlaceKind, number][] {
    const list = this.entries;
    if (!list) return [];
    const words = normalize(query).split(" ").filter((w) => w && !FILLER.has(w));
    if (!words.length || words.join(" ").length < 2) return [];
    // The whole query, and for longer ones every word and pair of words in it.
    const pieces: [string, number][] = [[words.join(" "), 1]];
    if (words.length > 1) {
      for (const w of words) pieces.push([w, 0.85]);
      for (let k = 0; k < words.length - 1; k++) pieces.push([`${words[k]} ${words[k + 1]}`, 0.9]);
    }
    const all: [PlaceKind, number][] = [];
    for (const entry of list) {
      let best = 0;
      for (const [typed, weight] of pieces) {
        for (const variant of variants(typed)) {
          for (const [phrase, phraseWeight] of entry.phrases) {
            const s = similarity(variant, phrase);
            // A word out of a longer search only counts as itself: "Albert Heijn" is no "alder".
            if (s === 0 || (weight < 1 && s < 1)) continue;
            // Terms many kinds share ("shop", "store") say little.
            const spread = phraseWeight === TERM ? Math.sqrt(this.shared.get(phrase) ?? 1) : 1;
            const score = (s * weight * phraseWeight) / spread;
            if (score > best) best = score;
          }
        }
      }
      if (best < 0.5) continue;
      const label = entry.names[language] ?? entry.names.en ?? Object.values(entry.names)[0];
      all.push([{ label, key: entry.key, value: entry.value, subclasses: [entry.value], needsName: false }, best]);
    }
    all.sort((a, b) => b[1] - a[1]);
    const seen = new Set<string>();
    const distinct = all.filter(([k]) => (seen.has(k.label) ? false : (seen.add(k.label), true)));
    // Only the clear favourite, and any about as likely.
    const top = distinct[0]?.[1];
    if (top == null) return distinct;
    return distinct.filter((it) => it[1] >= 0.7 && it[1] >= top - 0.1).slice(0, 3);
  },
};

/** The typed word and the singulars it could be the plural of, in a few languages. */
function variants(typed: string): string[] {
  const out = [typed];
  for (const suffix of ["s", "es", "en", "n", "e"]) {
    if (typed.endsWith(suffix)) {
      const v = typed.slice(0, -suffix.length);
      if (v.length >= 3 && !out.includes(v)) out.push(v);
    }
  }
  return out;
}

function similarity(typed: string, phrase: string): number {
  if (typed === phrase) return 1;
  if (typed.length < 3 || phrase.length < 3) return 0;
  // A typo or two, more for longer words.
  const allowed = phrase.length >= 9 ? 2 : phrase.length >= 5 ? 1 : 0;
  if (allowed > 0) {
    const d = editDistance(typed, phrase, allowed);
    if (d <= allowed) return 0.9 - 0.05 * d;
  }
  // Still typing it.
  if (typed.length >= 4 && phrase.startsWith(typed)) return 0.55 + (0.3 * typed.length) / phrase.length;
  return 0;
}
