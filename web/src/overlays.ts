import { i } from "./icons";
import type { PlaceKind } from "./placeKinds";

/** Where an [Overlay] is listed in the layers sheet. */
export type OverlayGroup = "Details" | "Transport" | "Outdoors" | "Weather" | "Air" | "Places" | "Netherlands";

export const GROUP_LABELS: Record<OverlayGroup, string> = {
  Details: "Map details",
  Transport: "Transport",
  Outdoors: "Outdoors",
  Weather: "Weather",
  Air: "Air",
  Places: "Places",
  Netherlands: "Netherlands",
};

export const AERIAL_HOST = "service.pdok.nl";

/** The Netherlands with the Wadden Islands, so no tiles are asked for elsewhere. */
export const NETHERLANDS: [number, number, number, number] = [3.2, 50.7, 7.3, 53.6];

/**
 * Things that can be shown over the map, from the layers button: raster [tiles] from elsewhere,
 * or the [rail] lines (OpenMapTiles subclasses) from the map's own data, drawn in [color].
 * The map's data only has metro and tram lines from street level; further out, the
 * [cityKinds] lines come from VersaTiles, whose tiles have them from city level. [pins] are
 * places of that kind as dots. Tiles only cover [bounds] (west, south, east, north), and only
 * from [minZoom].
 */
export interface OverlayDef {
  id: string;
  label: string;
  group: OverlayGroup;
  icon: string;
  /** A word on what it shows, or where and when. */
  note: string;
  tiles?: string;
  maxZoom?: number;
  minZoom?: number;
  bounds?: [number, number, number, number];
  opacity?: number;
  /** Dark lines on a see-through tile, which vanish on the dark map unless turned light. */
  invertInDark?: boolean;
  rail?: string[];
  color?: string;
  darkColor?: string;
  cityKinds?: string[];
  pins?: PlaceKind;
}

const pins = (label: string, key: string, value: string): PlaceKind => ({ label, key, value, subclasses: [value], needsName: false });

export const OVERLAYS: OverlayDef[] = [
  // Shaded relief, so hills and mountains stand out, and height lines from the same data.
  { id: "Terrain", label: "Terrain", group: "Details", icon: i("landscape"), note: "Hill shading" },
  { id: "Contours", label: "Contour lines", group: "Details", icon: i("waves"), note: "Height lines" },
  { id: "Trains", label: "Trains", group: "Transport", icon: i("train"), note: "Rail lines", rail: ["rail", "narrow_gauge", "preserved", "funicular"], color: "#C62828", darkColor: "#EF5350" },
  { id: "Metro", label: "Metro", group: "Transport", icon: i("subway"), note: "Lines", rail: ["subway", "light_rail", "monorail"], color: "#1565C0", darkColor: "#64B5F6", cityKinds: ["subway", "light_rail", "monorail"] },
  { id: "Trams", label: "Trams", group: "Transport", icon: i("tram"), note: "Lines", rail: ["tram"], color: "#E65100", darkColor: "#FFB74D", cityKinds: ["tram"] },
  // Bus routes from Transitous, for what's in view (see areaOverlays).
  { id: "Buses", label: "Buses", group: "Transport", icon: i("directions_bus"), note: "Next 30 minutes", color: "#6A1B9A", darkColor: "#CE93D8" },
  // Tracks, stations, switches and the like, by OpenRailwayMap.
  { id: "Railways", label: "Rail network", group: "Transport", icon: i("directions_railway"), note: "Tracks and signals", tiles: "https://tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png", maxZoom: 19 },
  { id: "Hiking", label: "Hiking", group: "Outdoors", icon: i("hiking"), note: "Marked routes", tiles: "https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png" },
  { id: "Cycling", label: "Cycling", group: "Outdoors", icon: i("directions_bike"), note: "Marked routes", tiles: "https://tile.waymarkedtrails.org/cycling/{z}/{x}/{y}.png" },
  { id: "Mtb", label: "Mountain biking", group: "Outdoors", icon: i("forest"), note: "Marked routes", tiles: "https://tile.waymarkedtrails.org/mtb/{z}/{x}/{y}.png" },
  { id: "Slopes", label: "Ski slopes", group: "Outdoors", icon: i("downhill_skiing"), note: "Pistes and lifts", tiles: "https://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png" },
  { id: "SeaMarks", label: "Sea marks", group: "Outdoors", icon: i("sailing"), note: "Buoys and lights", tiles: "https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png" },
  { id: "Rain", label: "Rain radar", group: "Weather", icon: i("umbrella"), note: "Last 2 hours" },
  { id: "Clouds", label: "Clouds", group: "Weather", icon: i("cloud"), note: "Last 3 hours" },
  { id: "LiveSatellite", label: "Live satellite", group: "Weather", icon: i("public"), note: "Last 3 hours" },
  { id: "Lightning", label: "Lightning", group: "Weather", icon: i("thunderstorm"), note: "Last 3 hours" },
  { id: "Wind", label: "Wind", group: "Weather", icon: i("air"), note: "3-day forecast" },
  { id: "CloudForecast", label: "Cloud forecast", group: "Weather", icon: i("filter_drama"), note: "3-day forecast" },
  { id: "Storms", label: "Storm risk", group: "Weather", icon: i("storm"), note: "3-day forecast" },
  { id: "Pm25", label: "PM2.5", group: "Air", icon: i("grain"), note: "Europe · forecast" },
  { id: "Pm10", label: "PM10", group: "Air", icon: i("masks"), note: "Europe · forecast" },
  { id: "No2", label: "NO₂", group: "Air", icon: i("factory"), note: "Europe · forecast" },
  { id: "Ozone", label: "Ozone", group: "Air", icon: i("cloud_circle"), note: "Europe · forecast" },
  { id: "Dust", label: "Dust", group: "Air", icon: i("tornado"), note: "Europe · forecast" },
  { id: "Uv", label: "UV", group: "Air", icon: i("sunny"), note: "World · forecast" },
  { id: "Co2", label: "CO₂", group: "Air", icon: i("co2"), note: "World · forecast" },
  { id: "Methane", label: "Methane", group: "Air", icon: i("bubble_chart"), note: "World · forecast" },
  // Measured now: Dutch stations and people's own sensors.
  { id: "AirStations", label: "Stations", group: "Air", icon: i("sensors"), note: "Netherlands · now" },
  { id: "AirSensors", label: "Sensors", group: "Air", icon: i("router"), note: "Citizen sensors · now" },
  { id: "Charging", label: "Charging", group: "Places", icon: i("ev_station"), note: "Zoom in", color: "#2E7D32", pins: pins("Charging station", "amenity", "charging_station") },
  { id: "Water", label: "Drinking water", group: "Places", icon: i("water_drop"), note: "Zoom in", color: "#0277BD", pins: pins("Drinking water", "amenity", "drinking_water") },
  { id: "Toilets", label: "Toilets", group: "Places", icon: i("wc"), note: "Zoom in", color: "#5D4037", pins: pins("Toilets", "amenity", "toilets") },
  { id: "Defibrillators", label: "AEDs", group: "Places", icon: i("monitor_heart"), note: "Zoom in · slower", color: "#C62828", pins: pins("Defibrillator (AED)", "emergency", "defibrillator") },
  { id: "BikeParking", label: "Bike parking", group: "Places", icon: i("pedal_bike"), note: "Zoom in", color: "#283593", pins: pins("Bike parking", "amenity", "bicycle_parking") },
  { id: "BikeRepair", label: "Bike repair", group: "Places", icon: i("handyman"), note: "Zoom in · slower", color: "#EF6C00", pins: pins("Bike repair station", "amenity", "bicycle_repair_station") },
  // Articles about places in view, from Wikipedia's own coordinates.
  { id: "WikiArticles", label: "Wikipedia", group: "Places", icon: i("menu_book"), note: "Articles nearby", color: "#455A64" },
  // Height of the ground (AHN) at half a meter a pixel, which PDOK only serves as WMS.
  {
    id: "Elevation", label: "Elevation", group: "Netherlands", icon: i("height"), note: "Height of the ground",
    tiles: `https://${AERIAL_HOST}/rws/ahn/wms/v1_0?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=dtm_05m&STYLES=&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=512&HEIGHT=512&FORMAT=image/png&TRANSPARENT=true`,
    maxZoom: 20, minZoom: 8, bounds: NETHERLANDS, opacity: 0.75,
  },
  // Property boundaries and parcel numbers from the Kadaster.
  {
    id: "Parcels", label: "Parcels", group: "Netherlands", icon: i("grid_on"), note: "Zoom in close",
    tiles: `https://${AERIAL_HOST}/kadaster/brk-kadastrale-kaart/wmts/v5_0/Kadastralekaart/EPSG:3857/{z}/{x}/{y}.png`,
    maxZoom: 21, minZoom: 15, bounds: NETHERLANDS, invertInDark: true,
  },
];

export const overlay = (id: string) => OVERLAYS.find((o) => o.id === id)!;

/** Pin overlays: places of a kind, or Wikipedia articles. */
export const isPins = (o: OverlayDef) => o.pins != null || o.id === "WikiArticles";

/**
 * The map's own points of interest have these kinds (as OpenMapTiles subclasses), so their pins
 * come straight from the map, with nothing more to load. The others are looked up.
 */
export const inMapTiles = (o: OverlayDef) => ["Charging", "Water", "Toilets", "BikeParking"].includes(o.id);
