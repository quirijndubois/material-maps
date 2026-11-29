import { metersBetween, type LatLng } from "./geo";
import type { Place } from "./places";
import { categoryById, type Category } from "./placeKinds";
import type { Route, TravelMode } from "./routing";

/** A place near the route: [ahead] meters further along it, and [off] meters to the side. */
export interface AlongHit {
  place: Place;
  ahead: number;
  off: number;
}

/** Finding places on the way: fuel, coffee, toilets along the rest of the route. */
export const AlongRoute = {
  /** How far to look ahead, and how far off the route places may be, by how one travels. */
  reach(mode: TravelMode): [number, number] {
    if (mode === "Car") return [250_000, 600];
    if (mode === "Bike") return [60_000, 300];
    return [15_000, 200];
  },

  /** The route ahead from [traveled], as a point every few hundred meters, for a corridor search. */
  path(route: Route, traveled: number, length: number): LatLng[] {
    const ahead = route.remainingFrom(traveled);
    if (ahead.length < 2) return ahead;
    const step = Math.max(length / 400, 300);
    const out = [ahead[0]];
    let since = 0;
    let covered = 0;
    for (let k = 1; k < ahead.length; k++) {
      const d = metersBetween(ahead[k - 1], ahead[k]);
      since += d;
      covered += d;
      if (since >= step) {
        out.push(ahead[k]);
        since = 0;
      }
      if (covered >= length) break;
    }
    if (out[out.length - 1] !== ahead[ahead.length - 1] && covered < length) out.push(ahead[ahead.length - 1]);
    return out;
  },

  /** [places] that are near the route and still ahead, closest along the way first. */
  rank(route: Route, traveled: number, places: Place[], radius: number): AlongHit[] {
    const seen = new Set<string>();
    return places
      .map((p) => {
        const progress = route.progress(p.lat, p.lon);
        const ahead = progress.traveled - traveled;
        return progress.offRoute > radius * 1.3 || ahead < -30 ? null : { place: p, ahead: Math.max(ahead, 0), off: progress.offRoute };
      })
      .filter((h): h is AlongHit => {
        if (!h) return false;
        const k = `${h.place.name}|${Math.trunc(h.place.lat * 3000)}|${Math.trunc(h.place.lon * 3000)}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .sort((a, b) => a.ahead - b.ahead)
      .slice(0, 150);
  },
};

/** The kinds of places one most often stops for on the way, by how one travels. */
export function commonStops(mode: TravelMode): Category[] {
  const ids = mode === "Car"
    ? ["Fuel", "Charging", "Cafes", "FastFood", "Restaurants", "Toilets", "Groceries", "Parking"]
    : ["Cafes", "Groceries", "Bakeries", "Toilets", "FastFood", "Restaurants", "Pharmacy"];
  return ids.map((id) => categoryById(id)!);
}
