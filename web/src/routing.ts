import { bearingBetween, clamp, decodePolyline, interpolate, ll, METERS_PER_DEGREE, metersBetween, toRadians, type LatLng } from "./geo";
import { HttpError, httpJson } from "./http";
import type { Settings } from "./settings";

export type TravelMode = "Car" | "Bike" | "Walk" | "Transit";
export const TRAVEL_MODES: TravelMode[] = ["Car", "Bike", "Walk", "Transit"];
export const COSTING: Record<TravelMode, string> = { Car: "auto", Bike: "bicycle", Walk: "pedestrian", Transit: "" };
export const MODE_LABEL: Record<TravelMode, string> = { Car: "Drive", Bike: "Bike", Walk: "Walk", Transit: "Transit" };

/** One lane at a junction: where it goes, and whether it's a lane to be in for the route. */
export interface Lane {
  indications: string[];
  valid: boolean;
  validIndication: string | null;
}

/** The direction to draw: the one the route uses if this is a lane for it. */
export const laneShown = (l: Lane) => l.validIndication ?? l.indications[0] ?? "straight";

/**
 * One turn instruction, in OSRM terms: [type] is like `turn`, `fork` or `roundabout`, and
 * [modifier] like `left` or `slight right`. [beginIndex] points into [Route.points].
 */
export interface Maneuver {
  type: string;
  modifier: string | null;
  instruction: string;
  distance: number;
  duration: number;
  beginIndex: number;
  /** The lanes at this maneuver, left to right; empty when the map doesn't say. */
  lanes: Lane[];
}

/** Something to say [at] meters along the route, such as "In 300 meters, turn left". */
export interface Announcement {
  at: number;
  text: string;
}

/** Speed limits along a route, in km/h, by segment of [Route.points]; 0 where unknown. */
export class SpeedLimits {
  constructor(private readonly bySegment: Int32Array) {}
  at(segment: number): number | null {
    const v = this.bySegment[segment];
    return v > 0 ? v : null;
  }
}

export class RouteError extends Error {}

export interface RouteProgress {
  next: Maneuver | null;
  /** Meters along the route. */
  traveled: number;
  /** Index into [Route.points] of the segment the user is on. */
  segment: number;
  distanceToNext: number;
  remainingDistance: number;
  remainingTime: number;
  offRoute: number;
  /** Compass direction of the route just ahead, in degrees. */
  heading: number;
  /** The closest point on the route. */
  snapped: LatLng;
  arrived: boolean;
}

const HEADING_SPAN = 4;
/** Meters between the points [Route.apartFrom] checks. */
const SAMPLE_METERS = 8;

export class Route {
  /** Distance along the route to each point, in meters. */
  private readonly along: Float64Array;

  constructor(
    readonly points: LatLng[],
    /** Meters. */
    readonly distance: number,
    /** Seconds. */
    readonly duration: number,
    readonly maneuvers: Maneuver[],
    readonly announcements: Announcement[] = [],
    /** [points] as Valhalla sent it, for looking up more about the roads. */
    readonly shape = "",
    /** Where each leg starts in [points]: one leg to each stop, then one to the destination. */
    readonly legStarts: number[] = [0],
  ) {
    this.along = new Float64Array(points.length);
    for (let k = 1; k < points.length; k++) this.along[k] = this.along[k - 1] + metersBetween(points[k - 1], points[k]);
  }

  /** The points of each leg, each ending where the next starts, from point [from] on. */
  legs(from = 0): [number, LatLng[]][] {
    const out: [number, LatLng[]][] = [];
    this.legStarts.forEach((s, leg) => {
      const start = Math.max(s, from);
      const end = this.legStarts[leg + 1] ?? this.points.length - 1;
      if (end - start >= 1) out.push([leg, this.points.slice(start, end + 1)]);
    });
    return out;
  }

  /** The leg point [index] is on. */
  legAt(index: number): number {
    let leg = 0;
    this.legStarts.forEach((s, k) => {
      if (s <= index) leg = k;
    });
    return leg;
  }

  get length() {
    return this.along[this.along.length - 1] ?? 0;
  }

  /** The closest spot on segments [first]..[last] to a point: which segment, how far along it (0..1), and meters away. */
  private nearest(lat: number, lon: number, first: number, last: number) {
    const cosLat = Math.cos(toRadians(lat));
    let best = { segment: Math.max(first, 0), t: 0, distance: Number.MAX_VALUE };
    const p = this.points;
    for (let k = first; k <= last; k++) {
      // Flat local coordinates in meters around the current position; fine at these distances.
      const ax = (p[k].lon - lon) * cosLat * METERS_PER_DEGREE;
      const ay = (p[k].lat - lat) * METERS_PER_DEGREE;
      const dx = (p[k + 1].lon - lon) * cosLat * METERS_PER_DEGREE - ax;
      const dy = (p[k + 1].lat - lat) * METERS_PER_DEGREE - ay;
      const lengthSquared = dx * dx + dy * dy;
      const t = lengthSquared === 0 ? 0 : clamp((-ax * dx - ay * dy) / lengthSquared, 0, 1);
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d < best.distance) best = { segment: k, t, distance: d };
    }
    return best;
  }

  private alongAt(segment: number, t: number) {
    return this.points.length < 2 ? 0 : this.along[segment] + t * (this.along[segment + 1] - this.along[segment]);
  }

  /** Where [lat]/[lon] is along this route, snapped to the closest segment. */
  progress(lat: number, lon: number): RouteProgress {
    const best = this.nearest(lat, lon, 0, this.points.length - 2);
    const bestAlong = this.alongAt(best.segment, best.t);
    const total = this.length;
    const next = this.maneuvers.find((m) => m.beginIndex > best.segment) ?? this.maneuvers[this.maneuvers.length - 1] ?? null;
    const nextAt = next ? this.along[clamp(next.beginIndex, 0, this.points.length - 1)] : total;
    const remaining = Math.max(total - bestAlong, 0);
    const p = this.points;
    return {
      next,
      traveled: bestAlong,
      segment: best.segment,
      distanceToNext: Math.max(nextAt - bestAlong, 0),
      remainingDistance: remaining,
      remainingTime: total > 0 ? (this.duration * remaining) / total : 0,
      offRoute: best.distance,
      heading: this.directionAt(bestAlong),
      snapped: p[best.segment + 1] ? interpolate(p[best.segment], p[best.segment + 1], best.t) : p[0] ?? ll(lat, lon),
      arrived: remaining < 25,
    };
  }

  /**
   * The stretches of this route more than [within] meters from [other], each running on to the
   * points where it meets [other] again, so it joins that line rather than stopping short.
   */
  apartFrom(other: Route, within = 15): LatLng[][] {
    const points = this.points;
    if (points.length < 2 || other.points.length < 2) return [points];
    // Every few meters along this route, so long straight segments aren't judged by their ends only.
    const samples = [points[0]];
    const vertex = [true];
    for (let k = 1; k < points.length; k++) {
      const steps = Math.max(Math.ceil(metersBetween(points[k - 1], points[k]) / SAMPLE_METERS), 1);
      for (let s = 1; s <= steps; s++) {
        samples.push(interpolate(points[k - 1], points[k], s / steps));
        vertex.push(s === steps);
      }
    }
    const near = other.segmentsNear(within);
    const apart = samples.map((it) => !near(it).some((s) => other.nearest(it.lat, it.lon, s, s).distance <= within));
    const stretches: LatLng[][] = [];
    let k = 0;
    while (k < samples.length) {
      if (!apart[k]) {
        k++;
        continue;
      }
      const start = Math.max(k - 1, 0);
      while (k < samples.length && apart[k]) k++;
      const end = Math.min(k, samples.length - 1);
      const stretch: LatLng[] = [];
      for (let s = start; s <= end; s++) if (s === start || s === end || vertex[s]) stretch.push(samples[s]);
      stretches.push(stretch);
    }
    return stretches;
  }

  /**
   * A lookup of the segments that may lie within [within] meters of a point: the route's
   * segments filed in a grid of squares that size, so a long route isn't searched end to end.
   */
  private segmentsNear(within: number): (p: LatLng) => number[] {
    const cosLat = Math.cos(toRadians(this.points[0].lat));
    const size = within * 2;
    const cell = (p: LatLng): [number, number] => [Math.floor((p.lon * cosLat * METERS_PER_DEGREE) / size), Math.floor((p.lat * METERS_PER_DEGREE) / size)];
    const grid = new Map<string, number[]>();
    const p = this.points;
    for (let k = 0; k < p.length - 1; k++) {
      const steps = Math.max(Math.ceil(metersBetween(p[k], p[k + 1]) / (size / 2)), 1);
      const cells = new Set<string>();
      for (let s = 0; s <= steps; s++) cells.add(cell(interpolate(p[k], p[k + 1], s / steps)).join(","));
      for (const c of cells) {
        const list = grid.get(c);
        if (list) list.push(k);
        else grid.set(c, [k]);
      }
    }
    return (q) => {
      const [x, y] = cell(q);
      const out: number[] = [];
      for (let cx = x - 1; cx <= x + 1; cx++) for (let cy = y - 1; cy <= y + 1; cy++) out.push(...(grid.get(`${cx},${cy}`) ?? []));
      return out;
    };
  }

  /** The segment [meters] along the route falls in. */
  private segmentAt(meters: number): number {
    const m = clamp(meters, 0, this.length);
    let lo = 0;
    let hi = this.along.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.along[mid] <= m) lo = mid;
      else hi = mid - 1;
    }
    return clamp(lo, 0, Math.max(this.points.length - 2, 0));
  }

  /** The spot [meters] along the route. */
  pointAt(meters: number): LatLng {
    const p = this.points;
    if (p.length < 2) return p[0] ?? ll(0, 0);
    const k = this.segmentAt(meters);
    const t = clamp((meters - this.along[k]) / Math.max(this.along[k + 1] - this.along[k], 1e-6), 0, 1);
    return interpolate(p[k], p[k + 1], t);
  }

  /**
   * Which way the road goes [meters] along the route, over a few meters either side: a corner
   * turns the arrow within those few meters, while driving through it.
   */
  directionAt(meters: number, span = HEADING_SPAN): number {
    const p = this.points;
    if (p.length < 2) return 0;
    const from = clamp(meters - span, 0, this.length);
    const to = clamp(meters + span, 0, this.length);
    if (to - from < 1) return bearingBetween(p[p.length - 2], p[p.length - 1]);
    return bearingBetween(this.pointAt(from), this.pointAt(to));
  }

  /**
   * Meters along the route and meters off it for [lat]/[lon], looking only at the stretch
   * between [from] and [to] meters along, so a fix next to a corner can't be taken for the
   * street it's about to turn into, or for a road it already passed.
   */
  locate(lat: number, lon: number, from: number, to: number): [number, number] {
    if (this.points.length < 2) return [0, Number.MAX_VALUE];
    const first = Math.max(this.segmentAt(from) - 1, 0);
    const last = Math.min(this.segmentAt(to) + 1, this.points.length - 2);
    const n = this.nearest(lat, lon, first, last);
    return [this.alongAt(n.segment, n.t), n.distance];
  }

  /** The part of the route from [meters] along it to the end. */
  remainingFrom(meters: number): LatLng[] {
    const p = this.points;
    if (p.length < 2 || meters <= 0) return p;
    let k = 1;
    while (k < p.length && this.along[k] <= meters) k++;
    if (k >= p.length) return [p[p.length - 1]];
    const t = (meters - this.along[k - 1]) / Math.max(this.along[k] - this.along[k - 1], 1e-6);
    return [interpolate(p[k - 1], p[k], t), ...p.slice(k)];
  }
}

/**
 * Turn-by-turn routing with Valhalla on the FOSSGIS server (https://valhalla1.openstreetmap.de),
 * built on OpenStreetMap data. Free, no API key; instructions come in the browser's language.
 * Answers come in OSRM's format, which adds lanes and timed voice announcements.
 */
export const Valhalla = {
  BASE: "https://valhalla1.openstreetmap.de",

  /** The best route first, then up to two alternatives (none when there are [stops] on the way). */
  async route(from: LatLng, stops: LatLng[], to: LatLng, mode: TravelMode, settings: Settings, signal?: AbortSignal): Promise<Route[]> {
    // 0 means avoid as far as possible, 0.5 is Valhalla's default.
    const use = (avoid: boolean) => (avoid ? 0 : 0.5);
    const costing: Record<string, number> = { use_ferry: use(settings.avoidFerries) };
    if (mode === "Car") {
      costing.use_highways = use(settings.avoidHighways);
      costing.use_tolls = use(settings.avoidTolls);
    }
    const request = {
      locations: [from, ...stops, to].map((p) => ({ lat: p.lat, lon: p.lon })),
      costing: COSTING[mode],
      costing_options: { [COSTING[mode]]: costing },
      alternates: stops.length ? 0 : 2,
      format: "osrm",
      voice_instructions: true,
      directions_options: { units: settings.units === "Imperial" ? "miles" : "kilometers", language: navigator.language || "en" },
    };
    let json: any;
    try {
      json = await httpJson(`${this.BASE}/route?json=${encodeURIComponent(JSON.stringify(request))}`, 30_000, signal);
    } catch (e) {
      if (e instanceof HttpError) throw new RouteError(errorMessage(e.body));
      throw e;
    }
    return (json.routes ?? []).map(parseRoute);
  },

  /** Speed limits along [route], matched from its shape; driving only. */
  async speedLimits(route: Route, signal?: AbortSignal): Promise<SpeedLimits> {
    const request = {
      encoded_polyline: route.shape,
      shape_match: "edge_walk",
      costing: "auto",
      filters: { attributes: ["edge.speed_limit", "edge.begin_shape_index", "edge.end_shape_index"], action: "include" },
    };
    const json: any = await httpJson(`${this.BASE}/trace_attributes?json=${encodeURIComponent(JSON.stringify(request))}`, 30_000, signal);
    const limits = new Int32Array(Math.max(route.points.length - 1, 0));
    for (const edge of json.edges ?? []) {
      const limit = edge.speed_limit ?? 0;
      const begin = clamp(edge.begin_shape_index ?? 0, 0, limits.length);
      const end = clamp(edge.end_shape_index ?? 0, begin, limits.length);
      for (let k = begin; k < end; k++) limits[k] = limit;
    }
    return new SpeedLimits(limits);
  },
};

function errorMessage(body: string): string {
  let error: any = null;
  try {
    error = JSON.parse(body);
  } catch {
    // Not JSON.
  }
  switch (error?.error_code) {
    case 171: return "There's no road near the start or the destination.";
    case 154:
    case 155: return "That's too far for this way of travelling.";
    case 442:
    case 443: return "No route found.";
    default: return error?.error || "Couldn't get directions.";
  }
}

function parseRoute(route: any): Route {
  const shape: string = route.geometry;
  const points = decodePolyline(shape);
  const maneuvers: Maneuver[] = [];
  const announcements: Announcement[] = [];
  let stepStart = 0;
  let searchFrom = 0;
  const legStarts: number[] = [];
  for (const leg of route.legs ?? []) {
    legStarts.push(searchFrom);
    for (const step of leg.steps ?? []) {
      const m = step.maneuver;
      const at = ll(m.location[1], m.location[0]);
      // Steps come in order and start on a point of the line, so look onward from the last
      // one; the closest point is only a fallback, as a route can pass by twice.
      let index = -1;
      for (let k = searchFrom; k < points.length; k++) {
        if (metersBetween(points[k], at) < 1) {
          index = k;
          break;
        }
      }
      if (index < 0) {
        let best = Number.MAX_VALUE;
        for (let k = searchFrom; k < points.length; k++) {
          const d = metersBetween(points[k], at);
          if (d < best) {
            best = d;
            index = k;
          }
        }
      }
      if (index < 0) index = searchFrom;
      searchFrom = index;
      const distance = step.distance ?? 0;
      maneuvers.push({
        type: m.type ?? "",
        modifier: m.modifier || null,
        instruction: m.instruction ?? "",
        distance,
        duration: step.duration ?? 0,
        beginIndex: index,
        lanes: (step.intersections?.[0]?.lanes ?? []).map((lane: any) => ({
          indications: lane.indications ?? [],
          valid: !!lane.valid,
          validIndication: lane.valid_indication || null,
        })),
      });
      // Each announcement says how far before the end of its step to speak it.
      for (const v of step.voiceInstructions ?? []) {
        announcements.push({ at: stepStart + distance - (v.distanceAlongGeometry ?? 0), text: v.announcement ?? "" });
      }
      stepStart += distance;
    }
  }
  return new Route(
    points,
    route.distance ?? 0,
    route.duration ?? 0,
    maneuvers,
    announcements.filter((a) => a.text.trim()).sort((a, b) => a.at - b.at),
    shape,
    legStarts.length ? legStarts : [0],
  );
}

/** Colors for the legs of a route with stops, after the app's own ([first]) for the first. */
const LEG_COLORS = ["#1E88E5", "#43A047", "#FB8C00", "#8E24AA", "#00897B", "#D81B60"];

/** The color of [leg], the stretch of route to stop number [leg], or after the last to the destination. */
export const legColor = (leg: number, first: string) => (leg === 0 ? first : LEG_COLORS[(leg - 1) % LEG_COLORS.length]);
