import { load, save } from "./storage";

export interface Place {
  name: string;
  subtitle: string;
  lat: number;
  lon: number;
  type?: string | null;
  /** OSM key such as `amenity` or `shop`; [type] is its value. */
  key?: string | null;
  /**
   * How well known the place is, 0 to 1, where the data says: from how many languages its
   * name is in. Used to put notable places first among results.
   */
  prominence?: number;
  /** The map's own kind of place (an OpenMapTiles class like `shop`), for places tapped on it. */
  poiClass?: string | null;
}

export const place = (name: string, subtitle: string, lat: number, lon: number, extra: Partial<Place> = {}): Place => ({
  name,
  subtitle,
  lat,
  lon,
  ...extra,
});

/** The same place, even if found again by another search with slightly different coordinates. */
export const isSameAs = (a: Place, b: Place) => a.name === b.name && Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lon - b.lon) < 1e-4;

/** Just what's kept of a place. */
const stored = (p: Place): Place => ({ name: p.name, subtitle: p.subtitle, lat: p.lat, lon: p.lon, type: p.type ?? null, key: p.key ?? null });

/** The last few places picked from search, newest first. */
export const RecentPlaces = {
  load: (): Place[] => load<Place[]>("recent-places", []),
  add(p: Place): Place[] {
    const places = [stored(p), ...RecentPlaces.load().filter((it) => !isSameAs(it, p))].slice(0, 8);
    save("recent-places", places);
    return places;
  },
  clear: () => save("recent-places", null),
};

/** A named list of saved places. Favourites always exists and can't be deleted. */
export interface PlaceList {
  id: string;
  name: string;
  places: Place[];
}

export const FAVOURITES = "favourites";

export const containing = (lists: PlaceList[], p: Place) => lists.filter((l) => l.places.some((it) => isSameAs(it, p)));

/** Saved places and lists, kept in this browser only. */
export const SavedPlaces = {
  load(): PlaceList[] {
    const lists = load<PlaceList[]>("saved-places", []);
    return lists.some((l) => l.id === FAVOURITES) ? lists : [{ id: FAVOURITES, name: "Favourites", places: [] }, ...lists];
  },
  save(lists: PlaceList[]): PlaceList[] {
    save("saved-places", lists);
    return lists;
  },
  create: (name: string, first: Place | null) =>
    SavedPlaces.save([...SavedPlaces.load(), { id: crypto.randomUUID(), name: name.trim(), places: first ? [stored(first)] : [] }]),
  rename: (id: string, name: string) => SavedPlaces.save(SavedPlaces.load().map((l) => (l.id === id ? { ...l, name: name.trim() } : l))),
  delete: (id: string) => SavedPlaces.save(SavedPlaces.load().filter((l) => l.id !== id || l.id === FAVOURITES)),
  /** Adds [p] to the list, or takes it off if it's already there. */
  toggle: (id: string, p: Place) =>
    SavedPlaces.save(
      SavedPlaces.load().map((l) => {
        if (l.id !== id) return l;
        return l.places.some((it) => isSameAs(it, p)) ? { ...l, places: l.places.filter((it) => !isSameAs(it, p)) } : { ...l, places: [...l.places, stored(p)] };
      }),
    ),
  remove: (id: string, p: Place) =>
    SavedPlaces.save(SavedPlaces.load().map((l) => (l.id === id ? { ...l, places: l.places.filter((it) => !isSameAs(it, p)) } : l))),

  /** All lists as GeoJSON: one point per place, with the lists it's on. */
  export(lists: PlaceList[]): string {
    const seen = new Set<string>();
    const features = lists
      .flatMap((l) => l.places)
      .filter((p) => {
        const k = `${p.name}|${p.lat}|${p.lon}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .map((p) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [p.lon, p.lat] },
        properties: { name: p.name, subtitle: p.subtitle, type: p.type ?? "", key: p.key ?? "", lists: containing(lists, p).map((l) => l.name) },
      }));
    return JSON.stringify({ type: "FeatureCollection", features }, null, 2);
  },

  /**
   * Adds the places in a GeoJSON file to the lists named in it, making lists that don't exist
   * yet. Points without lists go to Favourites. Returns the lists and how many were added.
   */
  import(geoJson: string): [PlaceList[], number] {
    let lists = SavedPlaces.load();
    let added = 0;
    const features: any[] = JSON.parse(geoJson)?.features ?? [];
    for (const feature of features) {
      if (feature?.geometry?.type !== "Point") continue;
      const [lon, lat] = feature.geometry.coordinates ?? [];
      if (typeof lat !== "number" || typeof lon !== "number") continue;
      const props = feature.properties ?? {};
      const p: Place = {
        name: props.name || props.title || "Saved place",
        subtitle: props.subtitle || props.address || "",
        lat,
        lon,
        type: props.type || null,
        key: props.key || null,
      };
      const names: string[] = Array.isArray(props.lists) && props.lists.length ? props.lists : ["Favourites"];
      for (const name of names) {
        let list = lists.find((l) => l.name.toLowerCase() === String(name).toLowerCase());
        if (!list) {
          list = { id: crypto.randomUUID(), name: String(name), places: [] };
          lists = [...lists, list];
        }
        if (!list.places.some((it) => isSameAs(it, p))) {
          const id = list.id;
          lists = lists.map((l) => (l.id === id ? { ...l, places: [...l.places, p] } : l));
          added++;
        }
      }
    }
    return [SavedPlaces.save(lists), added];
  },
};

/** Home and Work: one place each, for directions in one tap. */
export type Shortcut = "Home" | "Work";
export const SHORTCUTS: Shortcut[] = ["Home", "Work"];

export const Shortcuts = {
  load: (): Partial<Record<Shortcut, Place>> => load("shortcuts", {}),
  set(shortcut: Shortcut, p: Place | null) {
    const all = { ...Shortcuts.load() };
    if (p) all[shortcut] = stored(p);
    else delete all[shortcut];
    save("shortcuts", all);
    return all;
  },
};

export const placeCount = (n: number) => (n === 1 ? "1 place" : `${n} places`);
