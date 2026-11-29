import { clamp, decodePolyline, ll, metersBetween, clock, type LatLng } from "./geo";
import { HttpError, httpJson } from "./http";
import { i } from "./icons";
import type { Place } from "./places";
import { Route, RouteError, type Announcement, type Maneuver } from "./routing";
import type { Access, TransitAccess } from "./settings";

/** How departures are grouped into tabs. */
export type TransitKind = "Train" | "Metro" | "Tram" | "Bus" | "Ferry" | "Other";
export const TRANSIT_KINDS: TransitKind[] = ["Train", "Metro", "Tram", "Bus", "Ferry", "Other"];
export const TRANSIT_KIND_ICONS: Record<TransitKind, string> = {
  Train: i("train-fill"),
  Metro: i("subway-fill"),
  Tram: i("tram-fill"),
  Bus: i("directions_bus-fill"),
  Ferry: i("directions_boat-fill"),
  Other: i("schedule-fill"),
};

export function transitKind(mode: string): TransitKind {
  switch (mode) {
    case "BUS":
    case "COACH": return "Bus";
    case "TRAM":
    case "CABLE_CAR": return "Tram";
    case "SUBWAY":
    case "METRO": return "Metro";
    case "FERRY": return "Ferry";
    case "RAIL":
    case "HIGHSPEED_RAIL":
    case "LONG_DISTANCE":
    case "NIGHT_RAIL":
    case "REGIONAL_RAIL":
    case "REGIONAL_FAST_RAIL":
    case "SUBURBAN": return "Train";
    default: return "Other";
  }
}

export function transitModeIcon(mode: string): string {
  switch (mode) {
    case "WALK": return i("directions_walk-fill");
    case "BIKE":
    case "RENTAL": return i("directions_bike-fill");
    case "CAR": return i("directions_car-fill");
    case "TAXI": return i("local_taxi-fill");
    case "BUS":
    case "COACH": return i("directions_bus-fill");
    case "TRAM":
    case "CABLE_CAR": return i("tram-fill");
    case "SUBWAY":
    case "METRO": return i("subway-fill");
    case "FERRY": return i("directions_boat-fill");
    default: return i("train-fill");
  }
}

/** One turn of a walk, ride or drive to or from a stop, as MOTIS gives it. */
export interface TransitStep {
  /** Like LEFT, SLIGHTLY_RIGHT, CIRCLE_CLOCKWISE or STAIRS. */
  direction: string;
  street: string | null;
  exit: string | null;
  start: LatLng;
}

/** A ride or a walk within a public transport journey. Times are epoch millis. */
export interface TransitLeg {
  /** MOTIS mode, such as WALK, BIKE, CAR, BUS, TRAM, SUBWAY, FERRY or REGIONAL_RAIL; TAXI for a drive asked for as one. */
  mode: string;
  /** For looking up the whole trip; rides only. */
  tripId: string | null;
  line: string | null;
  headsign: string | null;
  agency: string | null;
  /** Line colors as #RRGGBB when the operator publishes them. */
  color: string | null;
  textColor: string | null;
  fromName: string;
  fromStopId: string | null;
  fromTrack: string | null;
  toName: string;
  toTrack: string | null;
  departure: number;
  scheduledDeparture: number;
  arrival: number;
  scheduledArrival: number;
  realTime: boolean;
  cancelled: boolean;
  stops: number;
  /** Meters; walks only. */
  distance: number | null;
  points: LatLng[];
  /** Turn by turn; walks, rides and drives only. */
  steps: TransitStep[];
}

const STREET_MODES = new Set(["WALK", "BIKE", "RENTAL", "CAR", "TAXI"]);
export const isWalk = (leg: TransitLeg) => leg.mode === "WALK";
/** On one's own way rather than on a line: walking, cycling, driving or by taxi. */
export const isStreet = (leg: TransitLeg) => STREET_MODES.has(leg.mode);
export const delayMinutes = (time: number, scheduled: number) => Math.trunc((time - scheduled) / 60_000);

export interface Itinerary {
  legs: TransitLeg[];
  departure: number;
  arrival: number;
  transfers: number;
}
export const rides = (it: Itinerary) => it.legs.filter((l) => !isStreet(l));

export interface TransitPlan {
  itineraries: Itinerary[];
  nextPage: string | null;
}

export interface Departure {
  tripId: string | null;
  mode: string;
  line: string;
  headsign: string;
  color: string | null;
  textColor: string | null;
  stopName: string;
  stopId: string | null;
  track: string | null;
  time: number;
  scheduled: number;
  realTime: boolean;
  cancelled: boolean;
}

/** One stop of a [Trip]. Times are epoch millis, live where the operator shares them. */
export interface TripStop {
  name: string;
  stopId: string | null;
  lat: number;
  lon: number;
  track: string | null;
  arrival: number | null;
  scheduledArrival: number | null;
  departure: number | null;
  scheduledDeparture: number | null;
  cancelled: boolean;
}
/** When the vehicle is here: departure, or arrival at the last stop. */
export const stopTime = (s: TripStop) => s.departure ?? s.arrival ?? 0;
export const stopScheduled = (s: TripStop) => s.scheduledDeparture ?? s.scheduledArrival ?? stopTime(s);

/** Where a vehicle is along its trip, going by the times. */
export type TripPosition =
  | { kind: "NotStarted" }
  | { kind: "AtStop"; index: number }
  /** Left stop [after] and is [fraction] of the way to the next one. */
  | { kind: "Between"; after: number; fraction: number }
  | { kind: "Finished" };

/** A whole bus, train or tram run, from its first stop to its last. */
export class Trip {
  private alongCache?: Float64Array;
  private stopIndexCache?: number[];

  constructor(
    readonly mode: string,
    readonly line: string | null,
    readonly headsign: string | null,
    readonly agency: string | null,
    readonly color: string | null,
    readonly textColor: string | null,
    readonly realTime: boolean,
    readonly cancelled: boolean,
    readonly stops: TripStop[],
    readonly points: LatLng[],
  ) {}

  position(now: number): TripPosition {
    const stops = this.stops;
    if (!stops.length || now < stopTime(stops[0])) return { kind: "NotStarted" };
    let k = -1;
    stops.forEach((s, j) => {
      if ((s.arrival ?? stopTime(s)) <= now) k = j;
    });
    if (k >= stops.length - 1) return { kind: "Finished" };
    const leave = stopTime(stops[k]);
    if (now < leave) return { kind: "AtStop", index: k };
    const next = stops[k + 1].arrival ?? stopTime(stops[k + 1]);
    const fraction = next > leave ? (now - leave) / (next - leave) : 1;
    return { kind: "Between", after: k, fraction: clamp(fraction, 0, 1) };
  }

  /** Running distance along [points], in degrees; only compared with itself. */
  private get along() {
    if (!this.alongCache) {
      const p = this.points;
      const a = new Float64Array(p.length);
      for (let k = 1; k < p.length; k++) {
        a[k] = a[k - 1] + Math.hypot(p[k].lat - p[k - 1].lat, (p[k].lon - p[k - 1].lon) * Math.cos((p[k].lat * Math.PI) / 180));
      }
      this.alongCache = a;
    }
    return this.alongCache;
  }

  /** For each stop, the closest point of the line, searching onward from the previous stop. */
  private get stopPointIndex() {
    if (!this.stopIndexCache) {
      let start = 0;
      this.stopIndexCache = this.stops.map((stop) => {
        let best = start;
        let bestD = Number.MAX_VALUE;
        for (let k = start; k < this.points.length; k++) {
          const d = Math.hypot(this.points[k].lat - stop.lat, this.points[k].lon - stop.lon);
          if (d < bestD) {
            bestD = d;
            best = k;
          }
        }
        start = best;
        return best;
      });
    }
    return this.stopIndexCache;
  }

  /** Where on the map [position] is: on the line between the stops, by distance. */
  locate(position: TripPosition): LatLng | null {
    const stops = this.stops;
    switch (position.kind) {
      case "NotStarted": return stops[0] ? ll(stops[0].lat, stops[0].lon) : null;
      case "Finished": return stops.length ? ll(stops[stops.length - 1].lat, stops[stops.length - 1].lon) : null;
      case "AtStop": return ll(stops[position.index].lat, stops[position.index].lon);
      case "Between": {
        const from = this.stopPointIndex[position.after];
        const to = this.stopPointIndex[position.after + 1];
        if (this.points.length < 2 || to <= from) {
          const a = stops[position.after];
          const b = stops[position.after + 1];
          return ll(a.lat + (b.lat - a.lat) * position.fraction, a.lon + (b.lon - a.lon) * position.fraction);
        }
        const along = this.along;
        const target = along[from] + (along[to] - along[from]) * position.fraction;
        let k = from + 1;
        while (k < to && along[k] < target) k++;
        const t = (target - along[k - 1]) / Math.max(along[k] - along[k - 1], 1e-6);
        const p = this.points;
        return ll(p[k - 1].lat + (p[k].lat - p[k - 1].lat) * t, p[k - 1].lon + (p[k].lon - p[k - 1].lon) * t);
      }
    }
  }
}

/** A trip to show, with what's already known about it so the header shows while it loads. */
export interface TripRef {
  tripId: string;
  mode: string;
  line: string | null;
  headsign: string | null;
  color: string | null;
  textColor: string | null;
  /** Where the user would get on, highlighted in the list. */
  boardingStopId: string | null;
}

export const departureTripRef = (d: Departure): TripRef | null =>
  d.tripId ? { tripId: d.tripId, mode: d.mode, line: d.line, headsign: d.headsign, color: d.color, textColor: d.textColor, boardingStopId: d.stopId } : null;

export const legTripRef = (l: TransitLeg): TripRef | null =>
  l.tripId ? { tripId: l.tripId, mode: l.mode, line: l.line, headsign: l.headsign, color: l.color, textColor: l.textColor, boardingStopId: l.fromStopId } : null;

/** A search result, with the words around it (street, town, province) that ranking looks at. */
export interface SearchHit {
  place: Place;
  context: string;
  /** Position in the answer of the service it came from. */
  rank: number;
  fromPhoton?: boolean;
}

const str = (o: any, key: string): string | null => {
  const v = o?.[key];
  return v == null || String(v).trim() === "" ? null : String(v);
};
const time = (o: any, key: string): number | null => {
  const v = str(o, key);
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
};

const PAGE_SEPARATOR = "\n";
/** The longest drive or ride to or from a stop that's looked for, in seconds. */
const ACCESS_SECONDS = 1800;

/**
 * Public transport journeys and departures from Transitous (https://transitous.org), a free
 * community-run MOTIS server. In the Netherlands it uses the OpenOV feed: NS, GVB, RET, HTM,
 * Arriva, Qbuzz and the rest, with live delays where the operator shares them.
 */
export const Transitous = {
  BASE: "https://api.transitous.org/api/v1",

  /**
   * Journeys from one place to another, getting to and from the stops on foot or as [access]
   * allows. [page] is a [TransitPlan.nextPage] of the same request, for later (or earlier) ones.
   */
  async plan(
    from: LatLng,
    to: LatLng,
    when: number | null,
    arriveBy: boolean,
    page: string | null,
    access: TransitAccess,
    signal?: AbortSignal,
  ): Promise<TransitPlan> {
    // Parking the car and being dropped off both come back as a drive, so a journey can only
    // say which it was when they're asked for separately: one request for each.
    const drives = (options: Access[]): (Access | null)[] => {
      const d = (["Car", "Taxi"] as Access[]).filter((a) => options.includes(a));
      return d.length ? d : [null];
    };
    const variants = drives(access.start).flatMap((s) => drives(access.end).map((e) => [s, e] as const));
    const pages = page?.split(PAGE_SEPARATOR);
    const plans = await Promise.all(
      variants.map(async ([startDrive, endDrive], k) => {
        const variantPage = pages?.[k];
        if (pages && !variantPage) return null;
        try {
          return { ok: await this.planOne(from, to, when, arriveBy, variantPage ?? null, access, startDrive, endDrive, signal) };
        } catch (e) {
          return { error: e };
        }
      }),
    );
    const found = plans.flatMap((p: any) => (p && "ok" in p ? [p.ok as TransitPlan] : []));
    if (!found.length) {
      const error = plans.find((p) => p && "error" in p) as { error: unknown } | undefined;
      throw error?.error ?? new RouteError("Couldn't plan a public transport trip.");
    }
    // The same walk-only journey can come from several requests.
    const seen = new Set<string>();
    const itineraries = found
      .flatMap((p) => p.itineraries)
      .filter((it) => {
        const key = JSON.stringify([it.departure, it.arrival, ...it.legs.map((l) => [l.mode, l.tripId])]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => (arriveBy ? b.departure - a.departure : a.arrival - b.arrival));
    const cursors = plans.map((p: any) => (p && "ok" in p ? p.ok.nextPage ?? "" : ""));
    return { itineraries, nextPage: cursors.some((c) => c) ? cursors.join(PAGE_SEPARATOR) : null };
  },

  async planOne(
    from: LatLng,
    to: LatLng,
    when: number | null,
    arriveBy: boolean,
    page: string | null,
    access: TransitAccess,
    startDrive: Access | null,
    endDrive: Access | null,
    signal?: AbortSignal,
  ): Promise<TransitPlan> {
    const pre = ["WALK"];
    if (access.start.includes("Bike")) pre.push("BIKE");
    if (startDrive === "Car") pre.push("CAR_PARKING");
    if (startDrive === "Taxi") pre.push("CAR_DROPOFF");
    const post = ["WALK"];
    if (access.end.includes("Bike")) post.push("BIKE");
    if (endDrive === "Car") post.push("CAR");
    if (endDrive === "Taxi") post.push("CAR_DROPOFF");
    let url = `${this.BASE}/plan?fromPlace=${from.lat},${from.lon}&toPlace=${to.lat},${to.lon}`;
    url += `&time=${new Date(when ?? Date.now()).toISOString()}`;
    if (arriveBy) url += "&arriveBy=true";
    if (page) url += `&pageCursor=${encodeURIComponent(page)}`;
    // Cycling or driving reaches stations further away than the 15 minutes' walk MOTIS looks at.
    if (pre.length > 1) url += `&preTransitModes=${pre.join(",")}&maxPreTransitTime=${ACCESS_SECONDS}`;
    if (post.length > 1) url += `&postTransitModes=${post.join(",")}&maxPostTransitTime=${ACCESS_SECONDS}`;
    if (access.start.includes("Bike") && access.end.includes("Bike")) url += "&directModes=WALK,BIKE";
    let json: any;
    try {
      json = await httpJson(url, 30_000, signal);
    } catch (e) {
      if (e instanceof HttpError) throw new RouteError("Couldn't plan a public transport trip.");
      throw e;
    }
    const parse = (it: any) => asked(parseItinerary(it), startDrive, endDrive);
    const transit = (json.itineraries ?? []).map(parse);
    // Walking all the way is offered separately when the destination is close.
    const direct = page == null ? (json.direct ?? []).map(parse) : [];
    return { itineraries: [...transit, ...direct], nextPage: str(json, arriveBy ? "previousPageCursor" : "nextPageCursor") };
  },

  /** Upcoming departures from every stop within [radius] meters. */
  async departures(lat: number, lon: number, radius: number, count = 60, signal?: AbortSignal): Promise<Departure[]> {
    const json: any = await httpJson(`${this.BASE}/stoptimes?center=${lat},${lon}&radius=${radius}&n=${count}`, 15_000, signal);
    return (json.stopTimes ?? []).map((s: any): Departure => {
      const p = s.place ?? {};
      const t = time(p, "departure") ?? time(p, "arrival") ?? 0;
      return {
        tripId: str(s, "tripId"),
        mode: s.mode ?? "",
        line: str(s, "displayName") ?? str(s, "routeShortName") ?? str(s, "tripShortName") ?? "",
        headsign: str(s, "headsign") ?? "",
        color: str(s, "routeColor") ? `#${s.routeColor}` : null,
        textColor: str(s, "routeTextColor") ? `#${s.routeTextColor}` : null,
        stopName: p.name ?? "",
        stopId: str(p, "stopId"),
        track: str(p, "track"),
        time: t,
        scheduled: time(p, "scheduledDeparture") ?? time(p, "scheduledArrival") ?? t,
        realTime: !!s.realTime,
        cancelled: !!s.cancelled || !!s.tripCancelled,
      };
    });
  },

  /** Every stop of one run of a line, with live times. */
  async trip(tripId: string, signal?: AbortSignal): Promise<Trip> {
    const json: any = await httpJson(`${this.BASE}/trip?tripId=${encodeURIComponent(tripId)}`, 15_000, signal);
    const leg = json.legs[0];
    const places = [leg.from, ...(leg.intermediateStops ?? []), leg.to];
    const g = leg.legGeometry;
    return new Trip(
      leg.mode ?? "",
      str(leg, "displayName") ?? str(leg, "routeShortName") ?? str(leg, "tripShortName"),
      str(leg, "headsign"),
      str(leg, "agencyName"),
      str(leg, "routeColor") ? `#${leg.routeColor}` : null,
      str(leg, "routeTextColor") ? `#${leg.routeTextColor}` : null,
      !!leg.realTime,
      !!leg.cancelled,
      places.map((p: any) => ({
        name: p.name ?? "",
        stopId: str(p, "stopId"),
        lat: p.lat,
        lon: p.lon,
        track: str(p, "track"),
        arrival: time(p, "arrival"),
        scheduledArrival: time(p, "scheduledArrival"),
        departure: time(p, "departure"),
        scheduledDeparture: time(p, "scheduledDeparture"),
        cancelled: !!p.cancelled,
      })),
      g ? decodePolyline(g.points ?? "", Number(g.precision ?? 7) || 7) : [],
    );
  },

  /** Places, addresses and stops matching [text], biased toward the given point. */
  async geocode(text: string, near: LatLng | null, bias = 5, count = 12, signal?: AbortSignal): Promise<SearchHit[]> {
    let url = `${this.BASE}/geocode?text=${encodeURIComponent(text)}`;
    if (near) url += `&place=${near.lat},${near.lon}&placeBias=${bias}`;
    url += `&numResults=${count}`;
    const json: any[] = await httpJson(url, 15_000, signal);
    return json
      .slice(0, count)
      .map((m, k) => {
        const p = parseMatch(m);
        return p ? { place: p, context: matchContext(m), rank: k } : null;
      })
      .filter((h): h is SearchHit => h != null);
  },

  async reverseGeocode(lat: number, lon: number, signal?: AbortSignal): Promise<Place | null> {
    const json: any[] = await httpJson(`${this.BASE}/reverse-geocode?place=${lat},${lon}`, 15_000, signal);
    for (const m of json) {
      const p = parseMatch(m);
      if (p) return p;
    }
    return null;
  },
};

/** Calls a drive before the first ride, or after the last, a taxi when that was asked for. */
function asked(it: Itinerary, startDrive: Access | null, endDrive: Access | null): Itinerary {
  const first = it.legs.findIndex((l) => !isStreet(l));
  if (first < 0) return it;
  let last = -1;
  it.legs.forEach((l, k) => {
    if (!isStreet(l)) last = k;
  });
  return {
    ...it,
    legs: it.legs.map((leg, k) => {
      const taxi = leg.mode === "CAR" && ((k < first && startDrive === "Taxi") || (k > last && endDrive === "Taxi"));
      return taxi ? { ...leg, mode: "TAXI" } : leg;
    }),
  };
}

const modes = (m: any): string[] => m.modes ?? [];

/** Street, postcode and every area a match lies in, for ranking; "station" for stations. */
function matchContext(m: any): string {
  const parts = [str(m, "street"), str(m, "houseNumber"), str(m, "zip"), ...(m.areas ?? []).map((a: any) => str(a, "name"))];
  if (modes(m).some((x) => ["Train", "Metro"].includes(transitKind(x)))) parts.push("station");
  return parts.filter((p) => p).join(" ");
}

function parseMatch(m: any): Place | null {
  const name = str(m, "name");
  if (!name) return null;
  const areas: any[] = m.areas ?? [];
  // The area MOTIS would show by default is the town; add the province for context.
  const town = str(areas.find((a) => a.default), "name") ?? str(areas[areas.length - 1], "name");
  const region = str(areas.find((a) => a.adminLevel === 4), "name");
  const street = [str(m, "street"), str(m, "houseNumber")].filter((p) => p).join(" ") || null;
  const subtitle = [
    street !== name ? street : null,
    str(m, "zip"),
    town !== name ? town : null,
    region !== name && region !== town ? region : null,
  ]
    .filter((p) => p)
    .join(", ");
  // Categories look like "supermarket_14"; the number is a zoom level.
  const cat = str(m, "category");
  const category = cat ? cat.replace(/_[^_]*$/, "") : null;
  switch (m.type) {
    case "STOP": return stopPlace(name, m.lat, m.lon, new Set(modes(m).map(transitKind)), town);
    case "ADDRESS": return { name, subtitle, lat: m.lat, lon: m.lon, type: null, key: "building" };
    default: return { name, subtitle, lat: m.lat, lon: m.lon, type: category, key: null };
  }
}

function parseItinerary(it: any): Itinerary {
  const legs: TransitLeg[] = (it.legs ?? []).map((leg: any): TransitLeg => {
    const from = leg.from ?? {};
    const to = leg.to ?? {};
    const g = leg.legGeometry;
    return {
      mode: leg.mode ?? "",
      tripId: str(leg, "tripId"),
      line: str(leg, "displayName") ?? str(leg, "routeShortName"),
      headsign: str(leg, "headsign"),
      agency: str(leg, "agencyName"),
      color: str(leg, "routeColor") ? `#${leg.routeColor}` : null,
      textColor: str(leg, "routeTextColor") ? `#${leg.routeTextColor}` : null,
      fromName: from.name ?? "",
      fromStopId: str(from, "stopId"),
      fromTrack: str(from, "track"),
      toName: to.name ?? "",
      toTrack: str(to, "track"),
      departure: time(leg, "startTime") ?? 0,
      scheduledDeparture: time(leg, "scheduledStartTime") ?? time(leg, "startTime") ?? 0,
      arrival: time(leg, "endTime") ?? 0,
      scheduledArrival: time(leg, "scheduledEndTime") ?? time(leg, "endTime") ?? 0,
      realTime: !!leg.realTime,
      cancelled: !!leg.cancelled,
      stops: leg.intermediateStops?.length ?? 0,
      distance: typeof leg.distance === "number" ? leg.distance : null,
      points: g ? decodePolyline(g.points ?? "", Number(g.precision ?? 7) || 7) : [],
      steps: (leg.steps ?? []).map(parseStep).filter((s: TransitStep | null): s is TransitStep => s != null),
    };
  });
  return {
    legs,
    departure: time(it, "startTime") ?? legs[0]?.departure ?? 0,
    arrival: time(it, "endTime") ?? legs[legs.length - 1]?.arrival ?? 0,
    transfers: it.transfers ?? 0,
  };
}

function parseStep(step: any): TransitStep | null {
  const polyline = step.polyline;
  if (!polyline) return null;
  const start = decodePolyline(polyline.points ?? "", polyline.precision ?? 7)[0];
  if (!start) return null;
  return { direction: step.relativeDirection ?? "", street: str(step, "streetName"), exit: str(step, "exit"), start };
}

/** A stop as a [Place]; train stations get a wider departure radius than a single bus stop. */
export function stopPlace(name: string, lat: number, lon: number, kinds: Set<TransitKind>, town: string | null = null): Place {
  const sorted = TRANSIT_KINDS.filter((k) => kinds.has(k));
  return {
    name,
    subtitle: [sorted.join(" · ") || null, town && !name.startsWith(town) ? town : null].filter((p) => p).join(", "),
    lat,
    lon,
    type: kinds.has("Train") || kinds.has("Metro") ? "station" : "stop",
    key: "public_transport",
  };
}

/** OSM places that are stops or stations, and how far around them to look for departures. */
export function departureRadius(p: Place): number | null {
  const { key, type } = p;
  if (key === "railway" && (type === "station" || type === "halt")) return 300;
  if (key === "public_transport" && type === "station") return 300;
  if (key === "railway" && ["tram_stop", "subway_entrance", "stop", "platform"].includes(type ?? "")) return 120;
  if (key === "public_transport") return 120;
  if (key === "highway" && type === "bus_stop") return 80;
  if (key === "amenity" && (type === "bus_station" || type === "ferry_terminal")) return 200;
  return null;
}

/**
 * A public transport journey as a [Route] to navigate: all its legs as one line, with a
 * maneuver for each turn of the walks and drives, for boarding each ride and for getting off.
 * Boarding comes with its line, time and platform; getting off is announced a little before
 * the stop.
 */
export function itineraryToRoute(it: Itinerary, destination: string): Route {
  const points: LatLng[] = [];
  const legStarts: number[] = [];
  // Each leg's first point is the previous one's last; the line takes it once.
  const legBegin = it.legs.map((leg) => {
    const begin = Math.max(points.length - 1, 0);
    const shape = leg.points.length ? leg.points : [ll(0, 0)];
    points.push(...(points.length && metersBetween(points[points.length - 1], shape[0]) < 1 ? shape.slice(1) : shape));
    legStarts.push(begin);
    return begin;
  });
  const along = new Float64Array(points.length);
  for (let k = 1; k < points.length; k++) along[k] = along[k - 1] + metersBetween(points[k - 1], points[k]);
  const maneuvers: Maneuver[] = [];
  const announcements: Announcement[] = [];
  const add = (type: string, modifier: string | null, instruction: string, index: number, sayBefore: number | null) => {
    maneuvers.push({ type, modifier, instruction, distance: 0, duration: 0, beginIndex: clamp(index, 0, Math.max(points.length - 1, 0)), lanes: [] });
    if (sayBefore != null) announcements.push({ at: Math.max((along[index] ?? 0) - sayBefore, 0), text: instruction });
  };
  it.legs.forEach((leg, k) => {
    const begin = legBegin[k];
    const end = legBegin[k + 1] ?? points.length - 1;
    const next = it.legs[k + 1];
    if (isStreet(leg)) {
      // Where to: the stop, or, for a drive to a car park or drop-off, the stop after it.
      const to =
        (leg.toName && leg.toName !== "END" ? leg.toName : null) ??
        (next && isWalk(next) && next.toName && next.toName !== "END" ? `near ${next.toName}` : null) ??
        destination;
      const verb = leg.mode === "BIKE" || leg.mode === "RENTAL" ? "Cycle" : leg.mode === "CAR" ? "Drive" : leg.mode === "TAXI" ? "Take a taxi" : "Walk";
      // Ahead of a turn: a few steps on foot, more by bike, a block by car.
      const ahead = leg.mode === "WALK" ? 15 : leg.mode === "BIKE" || leg.mode === "RENTAL" ? 40 : 150;
      add("depart", null, `${verb} to ${to}`, begin, k === 0 ? 0 : 10);
      let from = begin;
      for (const step of leg.steps) {
        const m = stepManeuver(step.direction);
        if (!m) continue;
        // Steps come in order along the leg; look onward from the last one.
        let index = from;
        let best = Number.MAX_VALUE;
        for (let q = from; q <= end; q++) {
          const d = metersBetween(points[q], step.start);
          if (d < best) {
            best = d;
            index = q;
          }
        }
        if (index <= begin) continue;
        from = index;
        // The taxi driver knows the way.
        if (leg.mode === "TAXI") continue;
        add(m[0], m[1], stepInstruction(step, m[0], m[1]), index, ahead);
      }
    } else {
      const line = [leg.line, leg.headsign ? `to ${leg.headsign}` : null].filter((p) => p).join(" ") || leg.agency || "the next ride";
      let board = `Board ${line} at ${clock(leg.departure)}`;
      if (leg.fromTrack) board += `, platform ${leg.fromTrack}`;
      add("board", leg.mode, board, begin, 30);
      // Getting off: said a while before, as stops come quick on a bus and slow on a train.
      const length = (along[end] ?? 0) - (along[begin] ?? 0);
      let off = `Get off at ${leg.toName}`;
      if (leg.toTrack) off += `, platform ${leg.toTrack}`;
      add("alight", leg.mode, off, end, Math.min(600, length * 0.3));
    }
  });
  add("arrive", null, `Arrive at ${destination}`, points.length - 1, 15);
  return new Route(
    points,
    along[along.length - 1] ?? 0,
    (it.arrival - it.departure) / 1000,
    maneuvers,
    announcements.sort((a, b) => a.at - b.at),
    "",
    legStarts.length ? legStarts : [0],
  );
}

/** MOTIS's direction of a step in OSRM's terms, for the icons; null for one that's no turn. */
function stepManeuver(direction: string): [string, string | null] | null {
  switch (direction) {
    case "LEFT": return ["turn", "left"];
    case "RIGHT": return ["turn", "right"];
    case "SLIGHTLY_LEFT": return ["turn", "slight left"];
    case "SLIGHTLY_RIGHT": return ["turn", "slight right"];
    case "HARD_LEFT": return ["turn", "sharp left"];
    case "HARD_RIGHT": return ["turn", "sharp right"];
    case "UTURN_LEFT":
    case "UTURN_RIGHT": return ["turn", "uturn"];
    case "CIRCLE_CLOCKWISE": return ["roundabout", "right"];
    case "CIRCLE_COUNTERCLOCKWISE": return ["roundabout turn", "left"];
    case "STAIRS": return ["stairs", null];
    case "ELEVATOR": return ["elevator", null];
    default: return null;
  }
}

function stepInstruction(step: TransitStep, type: string, modifier: string | null): string {
  const onto = step.street ? ` onto ${step.street}` : "";
  if (type === "roundabout" || type === "roundabout turn") return `At the roundabout, take ${step.exit ? `exit ${step.exit}` : "the exit"}${onto}`;
  if (type === "stairs") return "Take the stairs";
  if (type === "elevator") return "Take the elevator";
  switch (modifier) {
    case "uturn": return `Make a U-turn${onto}`;
    case "slight left": return `Keep left${onto}`;
    case "slight right": return `Keep right${onto}`;
    default: return `Turn ${modifier}${onto}`;
  }
}
