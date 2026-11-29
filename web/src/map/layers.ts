import type { ImageSource, GeoJSONSource, Map as MapLibre, LayerSpecification } from "maplibre-gl";
import { AERIAL_HOST, NETHERLANDS, OVERLAYS } from "../overlays";
import type { Settings } from "../settings";
import { Cams, fieldOf, Satellite, WIND_SCALE, rgbaCss, type Forecast, type Reading } from "../weather";
import { CONTOUR_LAYER, CONTOUR_MAX_ZOOM, CONTOUR_MIN_ZOOM, CONTOUR_TILES } from "./contours";
import { tracked } from "./protocols";

const PREFIX = "layers-";
const SATELLITE = `${PREFIX}satellite`;
const AERIAL = `${PREFIX}aerial`;
const TERRAIN = `${PREFIX}terrain`;
/** Sentinel-2 cloudless 2016 by EOX: the whole world at 10 m a pixel, CC BY 4.0. */
const SATELLITE_TILES = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg";
/**
 * Aerial photos of the Netherlands from Beeldmateriaal Nederland via PDOK, at 8 cm a pixel,
 * CC BY 4.0. Drawn over the satellite photos from [AERIAL_ZOOM]; the white beyond the border
 * is made see-through (see protocols).
 */
const aerialTiles = (layer: string) => `https://${AERIAL_HOST}/hwh/luchtfotorgb/wmts/v1_0/${layer}/EPSG:3857/{z}/{x}/{y}.jpeg`;
const AERIAL_ZOOM = 12;
const aerialLayer = (year: number | null) => (year == null ? "Actueel_orthoHR" : year >= 2021 ? `${year}_orthoHR` : `${year}_ortho25`);
const TERRAIN_TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
const CITY_RAIL = `${PREFIX}city-rail`;
/** OpenStreetMap in the Shortbread schema; free to use, and fast. */
const CITY_RAIL_TILES = "https://tiles.versatiles.org/tiles/osm/{z}/{x}/{y}";
/** From this zoom the map's own data has metro and tram lines. */
const STREET_ZOOM = 14;
/** Metro and tram lines from VersaTiles show from this zoom, up to [STREET_ZOOM]. */
const CITY_ZOOM = 10;
const CONTOURS = `${PREFIX}contours`;
const CONTOUR_LABELS = `${PREFIX}contour-labels`;
export const RAIN_FRAMES = `${PREFIX}rain`;
export const satelliteFrames = (overlay: string) => `${PREFIX}sat-${overlay.toLowerCase()}`;
const FIELD = `${PREFIX}field-`;
const WIND = `${PREFIX}wind`;
const STATIONS = `${PREFIX}air-stations`;
const SENSORS = `${PREFIX}air-sensors`;

/** Only the photos, as a style of its own: for a preview of the map on satellite. */
export const SATELLITE_PREVIEW_STYLE = {
  version: 8,
  sources: {
    s: { type: "raster", tiles: [SATELLITE_TILES], tileSize: 256, maxzoom: 14 },
    a: { type: "raster", tiles: [tracked("Aerial photos", aerialTiles(aerialLayer(null)), "aerial")], tileSize: 256, minzoom: 12, maxzoom: 20, bounds: NETHERLANDS },
  },
  layers: [
    { id: "s", type: "raster", source: "s" },
    { id: "a", type: "raster", source: "a" },
  ],
};

/** The font the style's own labels are in, for ours. */
export function styleFont(map: MapLibre): string[] {
  for (const l of map.getStyle().layers) {
    const font = l.type === "symbol" ? (l.layout?.["text-font"] as unknown) : null;
    if (Array.isArray(font) && font.length && font.every((f) => typeof f === "string")) return font as string[];
  }
  return ["Noto Sans Regular"];
}

/** Adds [layer] just below [below], or on top when that isn't there. */
export function addBelow(map: MapLibre, layer: LayerSpecification, below: string) {
  map.addLayer(layer, map.getLayer(below) ? below : undefined);
}

function remove(map: MapLibre, id: string) {
  if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(id)) map.removeSource(id);
}

function removeAll(map: MapLibre, prefix: string) {
  for (const l of map.getStyle().layers) if (l.id.startsWith(prefix)) map.removeLayer(l.id);
  for (const id of Object.keys(map.getStyle().sources)) if (id.startsWith(prefix)) map.removeSource(id);
}

/** Which year's aerial photos each style has, as their PDOK layer. */
const aerialShown = new WeakMap<object, string>();
/** How the style itself had each of its layers, so turning things off can be undone. */
const styleVisibility = new WeakMap<object, Map<string, string>>();

/** Where terrain shading and contour lines go: over the land, but under roads, buildings and labels. */
function overLand(map: MapLibre, below: string): string | undefined {
  const id = map.getStyle().layers.find((l: any) => l.type === "symbol" || ["transportation", "building", "boundary"].includes(l["source-layer"]))?.id ?? below;
  return map.getLayer(id) ? id : undefined;
}

/**
 * Brings the map's layers in line with [settings]: satellite photos, labels, 3D buildings and
 * the overlays. Overlays go just below [below], so routes and pins stay on top. Safe to call
 * again whenever the settings change.
 */
export function applyLayers(map: MapLibre, settings: Settings, dark: boolean, below: string) {
  const style = map.style as object;
  let original = styleVisibility.get(style);
  if (!original) {
    original = new Map(map.getStyle().layers.filter((l) => !l.id.startsWith(PREFIX)).map((l) => [l.id, (l.layout as any)?.visibility ?? "visible"]));
    styleVisibility.set(style, original);
  }
  const show = (id: string, visible: boolean) => {
    const was = original!.get(id);
    if (was == null) return;
    const want = visible ? was : "none";
    if ((map.getLayoutProperty(id, "visibility") ?? "visible") !== want) map.setLayoutProperty(id, "visibility", want as any);
  };
  for (const l of map.getStyle().layers) {
    if (l.type === "fill-extrusion") show(l.id, settings.buildings3d);
    // On satellite, the photos take the place of the land, water and parks.
    else if (l.type === "fill" || l.type === "raster" || l.type === "hillshade") show(l.id, !settings.satellite);
    else if (l.type === "symbol") show(l.id, settings.labels);
  }

  if (settings.satellite) {
    if (!map.getLayer(SATELLITE)) {
      if (!map.getSource(SATELLITE)) map.addSource(SATELLITE, { type: "raster", tiles: [tracked("Satellite", SATELLITE_TILES)], tileSize: 256, maxzoom: 14 });
      const background = map.getStyle().layers.find((l) => l.type === "background");
      const layers = map.getStyle().layers;
      const next = background ? layers[layers.indexOf(background) + 1]?.id : layers[0]?.id;
      map.addLayer({ id: SATELLITE, type: "raster", source: SATELLITE }, next);
    }
    // Another year's photos come from another source.
    const year = aerialLayer(settings.aerialYear);
    if (aerialShown.get(style) !== year) remove(map, AERIAL);
    if (!map.getLayer(AERIAL)) {
      aerialShown.set(style, year);
      if (!map.getSource(AERIAL)) {
        map.addSource(AERIAL, {
          type: "raster",
          tiles: [tracked("Aerial photos", aerialTiles(year), "aerial")],
          tileSize: 256,
          minzoom: AERIAL_ZOOM,
          maxzoom: 20,
          bounds: NETHERLANDS,
        });
      }
      const layers = map.getStyle().layers;
      const next = layers[layers.findIndex((l) => l.id === SATELLITE) + 1]?.id;
      map.addLayer({ id: AERIAL, type: "raster", source: AERIAL }, next);
    }
    for (const id of [SATELLITE, AERIAL]) map.setPaintProperty(id, "raster-brightness-max", dark ? 0.8 : 1);
  } else {
    remove(map, AERIAL);
    remove(map, SATELLITE);
  }

  const on = new Set(settings.overlays);
  if (on.has("Terrain")) {
    if (!map.getLayer(TERRAIN)) {
      if (!map.getSource(TERRAIN)) {
        map.addSource(TERRAIN, { type: "raster-dem", tiles: [tracked("Terrain", TERRAIN_TILES)], tileSize: 256, encoding: "terrarium", maxzoom: 15 });
      }
      map.addLayer({ id: TERRAIN, type: "hillshade", source: TERRAIN }, overLand(map, below));
    }
    map.setPaintProperty(TERRAIN, "hillshade-exaggeration", settings.satellite ? 0.25 : 0.4);
    map.setPaintProperty(TERRAIN, "hillshade-shadow-color", dark ? "rgba(0,0,0,0.7)" : "rgba(60,50,40,0.55)");
    map.setPaintProperty(TERRAIN, "hillshade-highlight-color", dark ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.35)");
    map.setPaintProperty(TERRAIN, "hillshade-accent-color", dark ? "rgba(0,0,0,0.3)" : "rgba(60,50,40,0.25)");
  } else {
    remove(map, TERRAIN);
  }

  if (on.has("Contours")) addContours(map, dark, below);
  else {
    remove(map, CONTOUR_LABELS);
    remove(map, CONTOURS);
  }
  removeWeather(map, on);

  // Rail lines from the map's own data. Most metro runs underground, so tunnels are drawn too,
  // only fainter; sidings and yards are left out.
  const railWidth: any = ["interpolate", ["exponential", 1.4], ["zoom"], 9, 1.2, 13, 2.5, 17, 5, 20, 9];
  const wantsCityRail = OVERLAYS.some((o) => o.cityKinds && on.has(o.id));
  if (wantsCityRail && !map.getSource(CITY_RAIL)) {
    map.addSource(CITY_RAIL, { type: "vector", tiles: [tracked("Metro and trams", CITY_RAIL_TILES)], maxzoom: STREET_ZOOM });
  }
  const railSource = (map.getStyle().layers.find((l: any) => l.type === "line" && l["source-layer"] === "transportation") as any)?.source;
  for (const o of OVERLAYS) {
    if (!o.rail) continue;
    const id = PREFIX + o.id.toLowerCase();
    const cityId = `${id}-city`;
    const shown = on.has(o.id);
    if (shown && railSource && !map.getLayer(id)) {
      addBelow(map, {
        id,
        type: "line",
        source: railSource,
        "source-layer": "transportation",
        minzoom: o.cityKinds ? STREET_ZOOM : 0,
        // Trains are "rail"; metro, light rail and trams are "transit".
        filter: ["all", ["in", ["get", "class"], ["literal", ["rail", "transit"]]], ["in", ["get", "subclass"], ["literal", o.rail]], ["!", ["has", "service"]]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-width": railWidth, "line-opacity": ["match", ["get", "brunnel"], "tunnel", 0.5, 0.95] },
      }, below);
    }
    if (shown && o.cityKinds && !map.getLayer(cityId)) {
      addBelow(map, {
        id: cityId,
        type: "line",
        source: CITY_RAIL,
        "source-layer": "streets",
        minzoom: CITY_ZOOM,
        maxzoom: STREET_ZOOM,
        filter: ["all", ["in", ["get", "kind"], ["literal", o.cityKinds]], ["!", ["has", "service"]]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-width": railWidth, "line-opacity": ["case", ["to-boolean", ["get", "tunnel"]], 0.5, 0.95] },
      }, below);
    }
    for (const layerId of [id, cityId]) {
      if (!map.getLayer(layerId)) continue;
      if (shown) map.setPaintProperty(layerId, "line-color", dark ? o.darkColor : o.color);
      else map.removeLayer(layerId);
    }
  }
  if (!wantsCityRail && map.getSource(CITY_RAIL)) map.removeSource(CITY_RAIL);

  for (const o of OVERLAYS) {
    if (!o.tiles) continue;
    const id = PREFIX + o.id.toLowerCase();
    if (on.has(o.id)) {
      if (!map.getLayer(id)) {
        if (!map.getSource(id)) {
          map.addSource(id, {
            type: "raster",
            tiles: [tracked(o.label, o.tiles)],
            tileSize: 256,
            minzoom: o.minZoom ?? 0,
            maxzoom: o.maxZoom ?? 18,
            ...(o.bounds ? { bounds: o.bounds } : {}),
          });
        }
        addBelow(map, { id, type: "raster", source: id, paint: { "raster-opacity": o.opacity ?? 1 } }, below);
      }
      // Brightness the wrong way round turns dark lines light; turning the hue half way
      // round gives them back their color.
      const invert = dark && o.invertInDark;
      map.setPaintProperty(id, "raster-brightness-min", invert ? 0.9 : 0);
      map.setPaintProperty(id, "raster-brightness-max", invert ? 0 : dark ? 0.85 : 1);
      map.setPaintProperty(id, "raster-hue-rotate", invert ? 180 : 0);
    } else {
      remove(map, id);
    }
  }
}

/**
 * Height lines over the land, every 10 to 200 meters as the zoom asks (see contours), with
 * every fifth one bolder and labelled. Like the terrain shading, they go under roads.
 */
function addContours(map: MapLibre, dark: boolean, below: string) {
  if (!map.getLayer(CONTOURS)) {
    if (!map.getSource(CONTOURS)) {
      map.addSource(CONTOURS, { type: "vector", tiles: [CONTOUR_TILES], minzoom: CONTOUR_MIN_ZOOM, maxzoom: CONTOUR_MAX_ZOOM });
    }
    map.addLayer({
      id: CONTOURS,
      type: "line",
      source: CONTOURS,
      "source-layer": CONTOUR_LAYER,
      layout: { "line-join": "round" },
      paint: { "line-width": ["case", ["get", "major"], 1.1, 0.6] },
    }, overLand(map, below));
    addBelow(map, {
      id: CONTOUR_LABELS,
      type: "symbol",
      source: CONTOURS,
      "source-layer": CONTOUR_LAYER,
      filter: ["get", "major"],
      layout: {
        "symbol-placement": "line",
        "text-field": ["concat", ["to-string", ["get", "ele"]], " m"],
        "text-font": styleFont(map),
        "text-size": 10,
        "symbol-spacing": 300,
      },
      paint: { "text-halo-width": 1.5 },
    }, below);
  }
  map.setPaintProperty(CONTOURS, "line-color", dark ? "rgba(230,200,170,0.45)" : "rgba(140,90,40,0.5)");
  map.setPaintProperty(CONTOUR_LABELS, "text-color", dark ? "rgba(230,200,170,0.9)" : "rgba(120,75,30,0.9)");
  map.setPaintProperty(CONTOUR_LABELS, "text-halo-color", dark ? "rgba(0,0,0,0.6)" : "rgba(255,255,255,0.8)");
}

/**
 * Pictures over time, [frames] by their time, each its own layer named [prefix] and the time;
 * only the one at [time] shows. With [preload], all of them load at once so stepping through
 * them is instant; otherwise each loads once it's first shown, and is kept. Frames no longer
 * among [frames] go. The pictures only go up to [maxZoom]; closer in, they're enlarged.
 */
export function showFrames(
  map: MapLibre,
  prefix: string,
  frames: Map<number, string>,
  time: number | null,
  maxZoom: number,
  opacity: number,
  preload: boolean,
  below: string,
  label: string,
  transform: "raw" | "clouds" = "raw",
) {
  const ids = new Map([...frames.keys()].map((t) => [`${prefix}-${t}`, t]));
  for (const l of map.getStyle().layers) if (l.id.startsWith(`${prefix}-`) && !ids.has(l.id)) remove(map, l.id);
  for (const id of Object.keys(map.getStyle().sources)) if (id.startsWith(`${prefix}-`) && !ids.has(id)) map.removeSource(id);
  for (const [id, t] of ids) {
    if (!map.getLayer(id)) {
      if (!preload && t !== time) continue;
      if (!map.getSource(id)) map.addSource(id, { type: "raster", tiles: [tracked(label, frames.get(t)!, transform)], tileSize: 256, maxzoom: maxZoom });
      addBelow(map, { id, type: "raster", source: id, paint: { "raster-resampling": "linear", "raster-fade-duration": 0, "raster-opacity": 0 } }, below);
    }
    map.setPaintProperty(id, "raster-opacity", t === time ? opacity : 0);
  }
}

/** The forecast of [overlay] at [hour], as a picture over the forecast's area. */
export async function showField(map: MapLibre, overlay: string, forecast: Forecast, hour: number, below: string) {
  const spec = fieldOf(overlay);
  if (!spec) return;
  const id = FIELD + overlay.toLowerCase();
  const picture = forecast.picture(spec, hour);
  if (!picture) return;
  const image = await createImageBitmap(picture);
  if (!map.style) return;
  let source = map.getSource(id) as ImageSource | undefined;
  if (!source) {
    map.addSource(id, { type: "image", coordinates: forecast.grid.quad } as any);
    addBelow(map, { id, type: "raster", source: id, paint: { "raster-fade-duration": 0 } }, below);
    source = map.getSource(id) as ImageSource;
  }
  source.updateImage({ image, coordinates: forecast.grid.quad } as any);
}

/** An arrow pointing up, white, for the map to tint by wind speed. */
function windArrow(size: number): ImageData {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  const s = size;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(s * 0.5, s * 0.08);
  ctx.lineTo(s * 0.8, s * 0.45);
  ctx.lineTo(s * 0.6, s * 0.45);
  ctx.lineTo(s * 0.6, s * 0.92);
  ctx.lineTo(s * 0.4, s * 0.92);
  ctx.lineTo(s * 0.4, s * 0.45);
  ctx.lineTo(s * 0.2, s * 0.45);
  ctx.closePath();
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
}

/** The wind at [hour] as arrows: pointing where it blows, colored and sized by its speed. */
export function showWind(map: MapLibre, forecast: Forecast, hour: number, below: string) {
  const speed = forecast.values.get("wind_speed_10m")?.[hour];
  const direction = forecast.values.get("wind_direction_10m")?.[hour];
  if (!speed || !direction) return;
  if (!map.hasImage(WIND)) map.addImage(WIND, windArrow(64), { sdf: true, pixelRatio: 2 });
  if (!map.getSource(WIND)) map.addSource(WIND, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  if (!map.getLayer(WIND)) {
    addBelow(map, {
      id: WIND,
      type: "symbol",
      source: WIND,
      layout: {
        "icon-image": WIND,
        "icon-rotate": ["get", "to"],
        "icon-rotation-alignment": "map",
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "icon-size": ["interpolate", ["linear"], ["get", "speed"], 0, 0.6, 30, 1, 80, 1.5],
      },
      paint: {
        "icon-color": ["interpolate", ["linear"], ["get", "speed"], ...WIND_SCALE.stops.flatMap(([v, c]) => [v, rgbaCss(c)])] as any,
        "icon-halo-color": "rgba(0,0,0,0.5)",
        "icon-halo-width": 1,
      },
    }, below);
  }
  const features = forecast.grid.points
    .map((at, k) => ({ at, k }))
    .filter(({ k }) => !Number.isNaN(speed[k]) && !Number.isNaN(direction[k]))
    // Wind directions say where it comes from.
    .map(({ at, k }) => ({ type: "Feature" as const, geometry: { type: "Point" as const, coordinates: [at.lon, at.lat] }, properties: { speed: speed[k], to: (direction[k] + 180) % 360 } }));
  (map.getSource(WIND) as GeoJSONSource).setData({ type: "FeatureCollection", features });
}

/** Air quality forecasts drawn by the CAMS chart server, at the picked hour. */
export function showCams(map: MapLibre, overlay: string, label: string, times: number[], time: number | null, below: string) {
  const layer = Cams.layer(overlay);
  if (!layer) return;
  const frames = new Map(times.map((t) => Cams.frameTime(layer, t)).map((t) => [t, Cams.tiles(layer, t)]));
  showFrames(map, satelliteFrames(overlay), frames, time == null ? null : Cams.frameTime(layer, time), 7, 0.6, false, below, label);
}

/** Satellite pictures of the last hours, at the picked time. */
export function showSatellite(map: MapLibre, overlay: string, label: string, times: number[], time: number | null, below: string) {
  const layer = Satellite.layer(overlay);
  if (!layer) return;
  const opacity = overlay === "Clouds" ? 0.9 : overlay === "LiveSatellite" ? 0.75 : 1;
  const frames = new Map(times.map((t) => [t, Satellite.tiles(layer, t)]));
  showFrames(map, satelliteFrames(overlay), frames, time, 7, opacity, false, below, label, layer === Satellite.INFRARED ? "clouds" : "raw");
}

/** Measurements as dots in their color, with the value beside them closer in. */
export function showReadings(map: MapLibre, sensors: boolean, readings: Reading[], dark: boolean, below: string) {
  const id = sensors ? SENSORS : STATIONS;
  const labels = `${id}-labels`;
  if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  if (!map.getLayer(id)) {
    addBelow(map, {
      id,
      type: "circle",
      source: id,
      paint: { "circle-color": ["to-color", ["get", "color"]], "circle-radius": sensors ? 5 : 8, "circle-stroke-width": 1.5, "circle-opacity": 0.9 },
    }, below);
    addBelow(map, {
      id: labels,
      type: "symbol",
      source: id,
      minzoom: sensors ? 12 : 9,
      layout: { "text-field": ["get", "text"], "text-font": styleFont(map), "text-size": 11, "text-anchor": "left", "text-offset": [0.9, 0] },
      paint: { "text-halo-width": 1.5 },
    }, below);
  }
  map.setPaintProperty(id, "circle-stroke-color", dark ? "rgba(0,0,0,0.7)" : "#ffffff");
  map.setPaintProperty(labels, "text-color", dark ? "#ffffff" : "#202124");
  map.setPaintProperty(labels, "text-halo-color", dark ? "rgba(0,0,0,0.8)" : "rgba(255,255,255,0.9)");
  (map.getSource(id) as GeoJSONSource).setData({
    type: "FeatureCollection",
    features: readings.map((r) => ({ type: "Feature", geometry: { type: "Point", coordinates: [r.lon, r.lat] }, properties: { color: r.color, text: r.text } })),
  });
}

/** Takes away the weather and air overlays that are off. */
function removeWeather(map: MapLibre, on: Set<string>) {
  if (!on.has("Rain")) removeAll(map, `${RAIN_FRAMES}-`);
  for (const o of OVERLAYS) {
    if (on.has(o.id)) continue;
    if (Satellite.layer(o.id) || Cams.layer(o.id)) removeAll(map, `${satelliteFrames(o.id)}-`);
    if (fieldOf(o.id) && o.id !== "Wind") removeAll(map, FIELD + o.id.toLowerCase());
  }
  if (!on.has("Wind")) removeAll(map, WIND);
  if (!on.has("AirStations")) removeAll(map, STATIONS);
  if (!on.has("AirSensors")) removeAll(map, SENSORS);
}
