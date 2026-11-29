import type { GeoJSONSource, Map as MapLibre } from "maplibre-gl";
import type { LatLng } from "../geo";
import { legColor, type Route } from "../routing";
import { darker, type Scheme } from "../theme";
import { styleFont } from "./layers";
import { PoiIcons } from "./poiIcons";

export const ROUTE_SOURCE = "route";
const ROUTE_CASING_LAYER = "route-casing";
const ROUTE_LAYER = "route-line";
/** While navigating: the bit of route from the arrow to the next point of the line. */
export const ROUTE_HEAD_SOURCE = "route-head";
const ROUTE_HEAD_CASING_LAYER = "route-head-casing";
const ROUTE_HEAD_LAYER = "route-head-line";
export const ALT_ROUTE_SOURCE = "route-alternatives";
export const ALT_ROUTE_LAYER = "route-alternatives-line";
// Walks are drawn as dots by layers of their own, shown instead of the solid ones.
export const ALT_ROUTE_DOTS_LAYER = "route-alternatives-dots";
const ROUTE_DOTS_LAYER = "route-dots";
const ROUTE_HEAD_DOTS_LAYER = "route-head-dots";
export const SAVED_SOURCE = "saved-places";
export const SAVED_LAYER = "saved-places-dot";
export const RESULTS_SOURCE = "search-results";
export const RESULTS_LAYER = "search-results-dot";
const RESULTS_LABEL_LAYER = "search-results-label";
export const ALONG_SOURCE = "along-route";
export const ALONG_LAYER = "along-route-dot";
const ALONG_LABEL_LAYER = "along-route-label";
export const TRANSIT_WALK_SOURCE = "transit-walks";
export const TRANSIT_RIDE_SOURCE = "transit-rides";
export const TRIP_LINE_SOURCE = "trip-line";
export const TRIP_STOPS_SOURCE = "trip-stops";
export const TRIP_VEHICLE_SOURCE = "trip-vehicle";
export const MEASURE_LINE_SOURCE = "measure-line";
export const MEASURE_POINTS_SOURCE = "measure-points";
export const ACCURACY_SOURCE = "me-accuracy";

export const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/** Upright labels throughout: the styles set names of water, nature and areas in italics. */
export function uprightLabels(style: any): any {
  for (const layer of style.layers ?? []) {
    const fonts = layer.layout?.["text-font"];
    if (Array.isArray(fonts) && fonts.every((f) => typeof f === "string") && fonts.some((f) => f.includes("Italic"))) {
      layer.layout["text-font"] = fonts.map((f: string) => (f === "Noto Sans Italic" ? "Noto Sans Regular" : f.replace(" Italic", "")));
    }
  }
  return style;
}

/** Lines widen as the map zooms in, so the route still looks like a road close up; [border] is added at every zoom. */
const lineWidth = (width: number, border = 0): any => [
  "interpolate", ["exponential", 1.5], ["zoom"],
  10, width * 0.6 + border,
  14, width + border,
  17, width * 2.5 + border,
  20, width * 6 + border,
];

/**
 * The app's own layers on a newly loaded style: routes go above roads and buildings but below
 * the labels, which these styles keep at the end; pins and dots above everything.
 */
export function addAppLayers(map: MapLibre, colors: Scheme) {
  PoiIcons.apply(map);
  const accent = colors.primary;
  const casing = darker(accent, 0.35);
  const layers = map.getStyle().layers;
  let anchor = [...layers].reverse().find((l) => l.type !== "symbol")?.id;
  const nextAfter = (id: string | undefined) => {
    const all = map.getStyle().layers;
    const k = id ? all.findIndex((l) => l.id === id) : -1;
    return all[k + 1]?.id;
  };
  const add = (layer: any) => {
    map.addLayer(layer, nextAfter(anchor));
    anchor = layer.id;
  };
  const line = (id: string, source: string, color: any, width: number, border = 0, extra: any = {}) => ({
    id,
    type: "line",
    source,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": color, "line-width": lineWidth(width, border), ...extra },
  });
  for (const id of [ALT_ROUTE_SOURCE, ROUTE_SOURCE, ROUTE_HEAD_SOURCE, TRANSIT_WALK_SOURCE, TRANSIT_RIDE_SOURCE, TRIP_LINE_SOURCE, TRIP_STOPS_SOURCE, TRIP_VEHICLE_SOURCE, MEASURE_LINE_SOURCE, MEASURE_POINTS_SOURCE, SAVED_SOURCE, RESULTS_SOURCE, ALONG_SOURCE, ACCURACY_SOURCE]) {
    map.addSource(id, { type: "geojson", data: EMPTY });
  }
  // With stops, each leg in its own color: the app's for the first, then the others.
  const byLeg = (shade: number): any => ["match", ["coalesce", ["get", "leg"], 0], ...Array.from({ length: 16 }, (_, k) => [k, darker(legColor(k, accent), shade)]).flat(), accent];
  const dots = { "line-dasharray": [0, 2] };
  add(line(ALT_ROUTE_LAYER, ALT_ROUTE_SOURCE, colors.outline, 6));
  add(line(ROUTE_CASING_LAYER, ROUTE_SOURCE, byLeg(0.35), 6, 4));
  add(line(ROUTE_HEAD_CASING_LAYER, ROUTE_HEAD_SOURCE, byLeg(0.35), 6, 4));
  add(line(ROUTE_LAYER, ROUTE_SOURCE, byLeg(0), 6));
  add(line(ROUTE_HEAD_LAYER, ROUTE_HEAD_SOURCE, byLeg(0), 6));
  add(line(ALT_ROUTE_DOTS_LAYER, ALT_ROUTE_SOURCE, colors.outline, 6, 0, dots));
  add(line(ROUTE_DOTS_LAYER, ROUTE_SOURCE, byLeg(0), 6, 0, dots));
  add(line(ROUTE_HEAD_DOTS_LAYER, ROUTE_HEAD_SOURCE, byLeg(0), 6, 0, dots));
  // Walks as dots, rides in the line's own color.
  add(line("transit-walks-line", TRANSIT_WALK_SOURCE, colors.onSurfaceVariant, 5, 0, { "line-dasharray": [0, 1.8] }));
  add(line("transit-rides-casing", TRANSIT_RIDE_SOURCE, casing, 6, 3));
  add(line("transit-rides-line", TRANSIT_RIDE_SOURCE, ["to-color", ["get", "color"]], 6));
  add(line("trip-line-casing", TRIP_LINE_SOURCE, casing, 6, 3));
  add(line("trip-line-line", TRIP_LINE_SOURCE, ["to-color", ["get", "color"]], 6));

  map.addLayer({ id: "me-accuracy", type: "circle", source: ACCURACY_SOURCE, paint: { "circle-color": accent, "circle-opacity": 0.15, "circle-radius": ["get", "radius"], "circle-pitch-alignment": "map" } as any });
  map.addLayer({ id: "trip-stops-dot", type: "circle", source: TRIP_STOPS_SOURCE, paint: { "circle-radius": 4, "circle-color": "#ffffff", "circle-stroke-width": 2.5, "circle-stroke-color": ["to-color", ["get", "color"]] } });
  map.addLayer({ id: "trip-vehicle-dot", type: "circle", source: TRIP_VEHICLE_SOURCE, paint: { "circle-radius": 10, "circle-color": ["to-color", ["get", "color"]], "circle-stroke-width": 3, "circle-stroke-color": "#ffffff" } });
  map.addLayer({ id: SAVED_LAYER, type: "circle", source: SAVED_SOURCE, paint: { "circle-radius": 6, "circle-color": colors.tertiary, "circle-stroke-width": 2, "circle-stroke-color": "#ffffff" } });
  map.addLayer({ id: RESULTS_LAYER, type: "circle", source: RESULTS_SOURCE, paint: { "circle-radius": 7, "circle-color": colors.secondary, "circle-stroke-width": 2, "circle-stroke-color": "#ffffff" } });
  // Names next to the pins, where there's room: the map leaves out those that would overlap,
  // so more show as one zooms in. The best results get theirs first.
  const font = styleFont(map);
  const labels = (id: string, source: string) => ({
    id,
    type: "symbol",
    source,
    layout: {
      "text-field": ["get", "name"],
      "text-font": font,
      "text-size": 12.5,
      "text-anchor": "top",
      "text-offset": [0, 0.8],
      "text-max-width": 9,
      "symbol-sort-key": ["get", "order"],
    },
    paint: { "text-color": colors.onSurface, "text-halo-color": colors.surface, "text-halo-width": 1.6 },
  });
  // Places found along the route, in their own color, closest along the way labelled first.
  map.addLayer({ id: ALONG_LAYER, type: "circle", source: ALONG_SOURCE, paint: { "circle-radius": ["case", ["get", "focus"], 10, 7], "circle-color": colors.tertiary, "circle-stroke-width": 2, "circle-stroke-color": "#ffffff" } });
  map.addLayer(labels(ALONG_LABEL_LAYER, ALONG_SOURCE) as any);
  map.addLayer(labels(RESULTS_LABEL_LAYER, RESULTS_SOURCE) as any);
  map.addLayer({ id: "measure-line-line", type: "line", source: MEASURE_LINE_SOURCE, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": colors.tertiary, "line-width": lineWidth(4), "line-dasharray": [2, 1.5] } });
  map.addLayer({ id: "measure-points-dot", type: "circle", source: MEASURE_POINTS_SOURCE, paint: { "circle-radius": 6, "circle-color": "#ffffff", "circle-stroke-width": 3, "circle-stroke-color": colors.tertiary } });
}

/** A walk is drawn as dots, like the walks between rides; other routes as a solid line. */
export function showWalking(map: MapLibre, walking: boolean) {
  const show = (visible: boolean, ...ids: string[]) => ids.forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", visible ? "visible" : "none"));
  show(!walking, ALT_ROUTE_LAYER, ROUTE_CASING_LAYER, ROUTE_HEAD_CASING_LAYER, ROUTE_LAYER, ROUTE_HEAD_LAYER);
  show(walking, ALT_ROUTE_DOTS_LAYER, ROUTE_DOTS_LAYER, ROUTE_HEAD_DOTS_LAYER);
}

export function setData(map: MapLibre, source: string, data: GeoJSON.FeatureCollection | GeoJSON.Feature) {
  (map.getSource(source) as GeoJSONSource | undefined)?.setData(data);
}

export const point = (p: LatLng, properties: Record<string, unknown> = {}): GeoJSON.Feature => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties });

export const lineString = (points: LatLng[], properties: Record<string, unknown> = {}): GeoJSON.Feature => ({
  type: "Feature",
  geometry: { type: "LineString", coordinates: points.map((p) => [p.lon, p.lat]) },
  properties,
});

export const collection = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });

/** The route from point [from] on as lines, one per leg, each knowing which leg it is for its color. */
export const legFeatures = (route: Route, from = 0) => route.legs(from).map(([leg, points]) => lineString(points, { leg }));

/**
 * Draws only the part of the route still ahead while navigating. The stretch from the arrow to
 * the next point of the line is its own tiny source, cheap enough to redraw on every frame as
 * the arrow glides; the rest is only redrawn when the arrow passes a point of the line.
 */
export class RouteAhead {
  private route: Route | null = null;
  private segment = -1;

  draw(map: MapLibre, route: Route, at: LatLng) {
    if (route.points.length < 2) return;
    const p = route.progress(at.lat, at.lon);
    const next = p.segment + 1;
    if (route !== this.route || p.segment !== this.segment) {
      this.route = route;
      this.segment = p.segment;
      setData(map, ROUTE_SOURCE, collection(legFeatures(route, next)));
    }
    setData(map, ROUTE_HEAD_SOURCE, lineString([p.snapped, route.points[next]], { leg: route.legAt(p.segment) }));
  }

  clear(map: MapLibre) {
    this.route = null;
    this.segment = -1;
    setData(map, ROUTE_HEAD_SOURCE, EMPTY);
  }
}
