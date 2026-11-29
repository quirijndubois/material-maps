import type { Units } from "./geo";
import { CATEGORIES, categoryById } from "./placeKinds";
import { SHORTCUTS } from "./places";
import { load, save } from "./storage";
import { OVERLAYS } from "./overlays";

/** OpenFreeMap's styles; dark mode recolors them (see darkStyle). */
export type MapStyle = "Standard" | "Minimal";
export const MAP_STYLES: Record<MapStyle, { label: string; url: string }> = {
  Standard: { label: "Standard", url: "https://tiles.openfreemap.org/styles/liberty" },
  Minimal: { label: "Minimal", url: "https://tiles.openfreemap.org/styles/positron" },
};

export type Appearance = "System" | "Light" | "Dark";
/** The map's own colors, which can differ from the rest of the app. */
export type MapColors = "MatchApp" | "Light" | "Dark";
export const MAP_COLOR_LABELS: Record<MapColors, string> = { MatchApp: "Match app", Light: "Light", Dark: "Dark" };
export const UNIT_LABELS: Record<Units, string> = { Metric: "Kilometers", Imperial: "Miles" };

/** What the user drives around in while navigating. Tap it on the map to pick another. */
export type Vehicle = "Arrow" | "Taxi" | "BeanMini" | "Delorean" | "Herbie" | "Falcon" | "Routemaster" | "MysteryVan" | "Saucer" | "RubberDuck";
export const VEHICLES: [Vehicle, string][] = [
  ["Arrow", "Arrow"],
  ["Taxi", "Yellow cab"],
  ["BeanMini", "Mr Bean's Mini"],
  ["Delorean", "DeLorean"],
  ["Herbie", "Herbie"],
  ["Falcon", "Millennium Falcon"],
  ["Routemaster", "London bus"],
  ["MysteryVan", "Mystery Machine"],
  ["Saucer", "Flying saucer"],
  ["RubberDuck", "Rubber duck"],
];
export const vehicleLabel = (v: Vehicle) => VEHICLES.find((it) => it[0] === v)?.[1] ?? v;

/** Other ways than walking to get to the first stop, or on from the last one. */
export type Access = "Bike" | "Car" | "Taxi";
export const ACCESS: Access[] = ["Bike", "Car", "Taxi"];

/** How a journey may start and end besides walking, which is always allowed. */
export interface TransitAccess {
  start: Access[];
  end: Access[];
}

/** A button in the bar under the search bar: Home, Work or a kind of place. */
export interface QuickButton {
  id: string;
  label: string;
}
export const QUICK_BUTTONS: QuickButton[] = [...SHORTCUTS.map((s) => ({ id: s, label: s })), ...CATEGORIES.map((c) => ({ id: c.id, label: c.label }))];
export const quickButton = (id: string) => QUICK_BUTTONS.find((b) => b.id === id);

export interface Settings {
  appearance: Appearance;
  mapStyle: MapStyle;
  mapColors: MapColors;
  buildings3d: boolean;
  /** Satellite photos under the map's roads and labels. */
  satellite: boolean;
  /** Which year's aerial photos of the Netherlands to show on satellite; null for the latest. */
  aerialYear: number | null;
  /** The map's own names of places, streets and the like. */
  labels: boolean;
  overlays: string[];
  showSaved: boolean;
  units: Units;
  avoidHighways: boolean;
  avoidTolls: boolean;
  avoidFerries: boolean;
  voiceGuidance: boolean;
  vehicle: Vehicle;
  /** Ids of the quick buttons to show, in order. None by default: the bar only shows once some are picked. */
  quickButtons: string[];
  /** Besides walking, how public transport journeys may start and end. */
  transitAccess: TransitAccess;
}

/**
 * Aerial photo years PDOK has for the whole country, newest first: high resolution (8 cm) from
 * 2021, 25 cm before.
 */
export const AERIAL_YEARS = Array.from({ length: 11 }, (_, k) => 2026 - k);

export const DEFAULT_SETTINGS: Settings = {
  appearance: "System",
  mapStyle: "Standard",
  mapColors: "MatchApp",
  buildings3d: true,
  satellite: false,
  aerialYear: null,
  labels: true,
  overlays: [],
  showSaved: true,
  units: "Metric",
  avoidHighways: false,
  avoidTolls: false,
  avoidFerries: false,
  voiceGuidance: true,
  vehicle: "Arrow",
  quickButtons: [],
  transitAccess: { start: [], end: [] },
};

export function loadSettings(): Settings {
  const s = { ...DEFAULT_SETTINGS, ...load<Partial<Settings>>("settings", {}) };
  // Whatever's no longer known is left out.
  s.overlays = s.overlays.filter((id) => OVERLAYS.some((o) => o.id === id));
  s.quickButtons = s.quickButtons.filter((id) => quickButton(id) != null || categoryById(id) != null);
  if (s.aerialYear != null && !AERIAL_YEARS.includes(s.aerialYear)) s.aerialYear = null;
  if (!MAP_STYLES[s.mapStyle]) s.mapStyle = "Standard";
  if (!VEHICLES.some((v) => v[0] === s.vehicle)) s.vehicle = "Arrow";
  return s;
}

export const saveSettings = (s: Settings) => save("settings", s);
