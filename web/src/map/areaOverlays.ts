import type { GeoJSONSource, Map as MapLibre } from "maplibre-gl";
import { boundsContainsBounds, decodePolyline, padBounds, type Bounds } from "../geo";
import { httpJson } from "../http";
import { Loading } from "../loading";
import { inMapTiles, OVERLAYS, overlay, type OverlayDef } from "../overlays";
import type { Place } from "../places";
import { Overpass, Wikipedia } from "../details";
import { addBelow, styleFont } from "./layers";
import { badgeImage } from "./poiIcons";

/** A place shown by a pin overlay. */
export interface AreaPin {
  overlay: string;
  place: Place;
}

/** Closer in than this there's too much to look up. */
export const PINS_ZOOM = 13;
export const WIKI_ZOOM = 12;
export const BUS_ZOOM = 13;

export const PINS_LAYER = "area-pins";
export const TILE_PINS_LAYER = "area-tile-pins";
const PINS_SOURCE = "area-pins";
const BUS_SOURCE = "area-buses";
const BUS_LAYER = "area-buses";
const BUS_LABELS = "area-bus-labels";

/**
 * Remembers what was fetched for which area and key, to fetch again only when needed: when the
 * view leaves the area, or (with a zoom) when it's zoomed in or out a level or more, for things
 * whose detail goes with the zoom. The area is the view with [margin] of it added on each side,
 * so a little panning needs nothing new.
 */
export class AreaCache<T> {
  private area: Bounds | null = null;
  private key: string | null = null;
  private value: T | null = null;
  private zoom: number | null = null;

  constructor(private readonly margin = 0.5) {}

  async get(view: Bounds, key: unknown, zoom: number | null, fetch: (area: Bounds) => Promise<T>): Promise<T> {
    const k = JSON.stringify(key);
    const sameZoom = zoom == null || (this.zoom != null && Math.abs(this.zoom - zoom) < 1);
    if (this.value != null && this.key === k && sameZoom && this.area && boundsContainsBounds(this.area, view)) return this.value;
    const padded = padBounds(view, this.margin);
    const value = await fetch(padded);
    this.area = padded;
    this.key = k;
    this.zoom = zoom;
    this.value = value;
    return value;
  }
}

/** Places of the [overlays] in [area]: one Overpass query for all kinds, plus Wikipedia. */
export async function areaPins(overlays: OverlayDef[], area: Bounds, zoom: number): Promise<AreaPin[]> {
  const kinds = overlays.filter((o) => o.pins && !inMapTiles(o) && zoom >= PINS_ZOOM);
  const places = kinds.length
    ? (await Loading.track(kinds.map((o) => o.label).join(", "), () => Overpass.findAny(kinds.map((o) => o.pins!), area)))
        .map((p) => {
          const o = kinds.find((k) => k.pins!.key === p.key && k.pins!.value === p.type);
          return o ? { overlay: o.id, place: p } : null;
        })
        .filter((p): p is AreaPin => p != null)
    : [];
  const articles =
    overlays.some((o) => o.id === "WikiArticles") && zoom >= WIKI_ZOOM
      ? (await Loading.track("Wikipedia", () => Wikipedia.inArea(area))).map((p) => ({ overlay: "WikiArticles", place: p }))
      : [];
  return [...places, ...articles];
}

/** The pin overlays' icons: white on a dot in their own color, with a white ring. */
function addPinImages(map: MapLibre, ids: string[]) {
  for (const id of ids) {
    const name = `pin-${id}`;
    const o = overlay(id);
    if (!map.hasImage(name)) map.addImage(name, badgeImage(o.icon, o.color!, 26, 2), { pixelRatio: Math.max(window.devicePixelRatio || 1, 1) });
  }
}

/** Shows [pins] as round icons, just below [below]. */
export function showPins(map: MapLibre, pins: AreaPin[], below: string) {
  addPinImages(map, [...new Set(pins.map((p) => p.overlay))]);
  if (!map.getSource(PINS_SOURCE)) map.addSource(PINS_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  if (!map.getLayer(PINS_LAYER)) {
    addBelow(map, {
      id: PINS_LAYER,
      type: "symbol",
      source: PINS_SOURCE,
      // Where they'd crowd each other out, some are left out until zoomed in further.
      layout: { "icon-image": ["get", "icon"], "icon-allow-overlap": false, "icon-padding": 1 },
    }, below);
  }
  (map.getSource(PINS_SOURCE) as GeoJSONSource).setData({
    type: "FeatureCollection",
    features: pins.map((pin, k) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [pin.place.lon, pin.place.lat] },
      properties: { index: k, icon: `pin-${pin.overlay}` },
    })),
  });
}

/**
 * Pins for the [overlays] the map's own data has, drawn from its tiles: they show from street
 * level, where the tiles have every place.
 */
export function showTilePins(map: MapLibre, overlays: OverlayDef[], below: string) {
  const kinds = overlays.filter(inMapTiles);
  if (!kinds.length) {
    if (map.getLayer(TILE_PINS_LAYER)) map.removeLayer(TILE_PINS_LAYER);
    return;
  }
  addPinImages(map, kinds.map((o) => o.id));
  const source = (map.getStyle().layers.find((l: any) => l.type === "symbol" && l["source-layer"] === "poi") as any)?.source;
  if (!source) return;
  if (!map.getLayer(TILE_PINS_LAYER)) {
    addBelow(map, {
      id: TILE_PINS_LAYER,
      type: "symbol",
      source,
      "source-layer": "poi",
      minzoom: 14,
      layout: { "icon-allow-overlap": false, "icon-padding": 1 },
    }, below);
  }
  map.setFilter(TILE_PINS_LAYER, ["in", ["get", "subclass"], ["literal", kinds.map((o) => o.pins!.value)]]);
  map.setLayoutProperty(TILE_PINS_LAYER, "icon-image", ["match", ["get", "subclass"], ...kinds.flatMap((o) => [o.pins!.value, `pin-${o.id}`]), ""] as any);
}

export function hidePins(map: MapLibre) {
  if (map.getLayer(PINS_LAYER)) map.removeLayer(PINS_LAYER);
  if (map.getSource(PINS_SOURCE)) map.removeSource(PINS_SOURCE);
}

/**
 * Bus routes in [area], from what Transitous has running there in the next half hour: every
 * stretch between two stops, with the numbers of all lines along it.
 */
export async function busRoutes(area: Bounds, zoom: number): Promise<GeoJSON.FeatureCollection> {
  const now = new Date();
  const later = new Date(now.getTime() + 1_800_000);
  const segments: any[] = await Loading.track("Buses", () =>
    httpJson(
      `https://api.transitous.org/api/v1/map/trips?min=${area.south},${area.west}&max=${area.north},${area.east}` +
        `&startTime=${now.toISOString()}&endTime=${later.toISOString()}&zoom=${Math.trunc(zoom)}`,
      30_000,
    ),
  );
  // Stretches between the same two stops share one line, with all their numbers.
  const stretches = new Map<string, [string, Set<string>]>();
  for (const segment of segments) {
    if (!["BUS", "TROLLEYBUS", "COACH"].includes(segment.mode)) continue;
    const polyline = segment.polyline;
    if (!polyline) continue;
    const key = `${segment.from?.stopId ?? ""}|${segment.to?.stopId ?? ""}`;
    let entry = stretches.get(key);
    if (!entry) {
      entry = [polyline, new Set()];
      stretches.set(key, entry);
    }
    for (const trip of segment.trips ?? []) if (trip.routeShortName?.trim()) entry[1].add(trip.routeShortName);
  }
  const features: GeoJSON.Feature[] = [];
  for (const [polyline, refs] of stretches.values()) {
    const points = decodePolyline(polyline, 5);
    if (points.length < 2) continue;
    const sorted = [...refs].sort((a, b) => a.length - b.length || a.localeCompare(b));
    features.push({ type: "Feature", geometry: { type: "LineString", coordinates: points.map((p) => [p.lon, p.lat]) }, properties: { refs: sorted.join("  ·  ") } });
  }
  return { type: "FeatureCollection", features };
}

/** Shows the bus routes, in the Buses overlay's color, just below [below]. */
export function showBuses(map: MapLibre, lines: GeoJSON.FeatureCollection, dark: boolean, below: string) {
  if (!map.getSource(BUS_SOURCE)) map.addSource(BUS_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  if (!map.getLayer(BUS_LAYER)) {
    addBelow(map, {
      id: BUS_LAYER,
      type: "line",
      source: BUS_SOURCE,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-opacity": 0.8, "line-width": ["interpolate", ["exponential", 1.4], ["zoom"], 13, 2, 17, 4.5, 20, 8] },
    }, below);
    addBelow(map, {
      id: BUS_LABELS,
      type: "symbol",
      source: BUS_SOURCE,
      layout: { "symbol-placement": "line", "text-field": ["get", "refs"], "text-font": styleFont(map), "text-size": 11, "symbol-spacing": 350 },
      paint: { "text-halo-width": 1.6 },
    }, below);
  }
  const buses = OVERLAYS.find((o) => o.id === "Buses")!;
  const color = dark ? buses.darkColor! : buses.color!;
  map.setPaintProperty(BUS_LAYER, "line-color", color);
  map.setPaintProperty(BUS_LABELS, "text-color", color);
  map.setPaintProperty(BUS_LABELS, "text-halo-color", dark ? "rgba(0,0,0,0.8)" : "rgba(255,255,255,0.9)");
  (map.getSource(BUS_SOURCE) as GeoJSONSource).setData(lines);
}

export function hideBuses(map: MapLibre) {
  for (const id of [BUS_LABELS, BUS_LAYER]) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(BUS_SOURCE)) map.removeSource(BUS_SOURCE);
}
