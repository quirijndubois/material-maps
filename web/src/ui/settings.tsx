import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, i } from "../icons";
import { SHORTCUTS, type Place, type Shortcut } from "../places";
import {
  MAP_COLOR_LABELS, QUICK_BUTTONS, quickButton, UNIT_LABELS, VEHICLES, vehicleLabel,
  type Appearance, type MapColors, type Settings, type Vehicle,
} from "../settings";
import type { Units } from "../geo";
import { ARROW_PATH, vehicleModel } from "../vehicles";
import { Button, Checkbox, IconButton, ListItem, ModalSheet, openUrl, Segmented, Switch } from "./common";

const Heading = ({ text }: { text: string }) => <div class="title-small section-title">{text}</div>;
const Divider = () => <hr class="divider" style={{ margin: "8px 24px" }} />;

function Choice<T extends string>({ title, entries, selected, label, onSelect }: { title: string; entries: T[]; selected: T; label: (t: T) => string; onSelect: (t: T) => void }) {
  return (
    <div style={{ padding: "8px 24px" }}>
      <div class="body-large" style={{ paddingBottom: "8px" }}>{title}</div>
      <Segmented options={entries.map((e) => ({ value: e, label: label(e) }))} selected={selected} onSelect={onSelect} />
    </div>
  );
}

function Toggle({ title, subtitle, checked, onChange }: { title: string; subtitle?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div style={{ padding: "0 8px" }}>
      <ListItem headline={title} supporting={subtitle} trail={<Switch on={checked} />} onClick={() => onChange(!checked)} />
    </div>
  );
}

const Chevron = () => <Icon path={i("chevron_right")} />;

export function SettingsSheet({ settings, onChange, onClearHistory, shortcuts, onSetShortcut, onClearShortcut, onExport, onImport, onDismiss }: {
  settings: Settings;
  onChange: (s: Settings) => void;
  onClearHistory: (() => void) | null;
  shortcuts: Partial<Record<Shortcut, Place>>;
  onSetShortcut: (s: Shortcut) => void;
  onClearShortcut: (s: Shortcut) => void;
  onExport: () => void;
  onImport: () => void;
  onDismiss: () => void;
}) {
  const [page, setPage] = useState<"main" | "vehicle" | "quick">("main");
  if (page === "vehicle") {
    return (
      <ModalSheet onDismiss={onDismiss}>
        <div class="row" style={{ padding: "0 8px" }}>
          <IconButton icon={i("arrow_back")} label="Back" onClick={() => setPage("main")} />
          <span class="title-large">Your vehicle</span>
        </div>
        <div class="body-small variant" style={{ padding: "4px 24px" }}>What you drive around in while navigating. You can also tap it on the map.</div>
        <VehicleGrid selected={settings.vehicle} onSelect={(vehicle) => onChange({ ...settings, vehicle })} />
        <div style={{ height: "16px" }} />
      </ModalSheet>
    );
  }
  if (page === "quick") {
    return (
      <ModalSheet onDismiss={onDismiss}>
        <div class="row" style={{ padding: "0 8px" }}>
          <IconButton icon={i("arrow_back")} label="Back" onClick={() => setPage("main")} />
          <span class="title-large">Quick buttons</span>
        </div>
        <div class="body-small variant" style={{ padding: "4px 24px" }}>Buttons under the search bar, in this order.</div>
        <QuickButtonsEditor ids={settings.quickButtons} onChange={(quickButtons) => onChange({ ...settings, quickButtons })} />
        <div style={{ height: "16px" }} />
      </ModalSheet>
    );
  }
  return (
    <ModalSheet onDismiss={onDismiss}>
      <div class="title-large" style={{ padding: "8px 24px" }}>Settings</div>

      <Heading text="Map" />
      <Choice<Appearance> title="Appearance" entries={["System", "Light", "Dark"]} selected={settings.appearance} label={(a) => a} onSelect={(appearance) => onChange({ ...settings, appearance })} />
      <Choice<MapColors> title="Map colors" entries={["MatchApp", "Light", "Dark"]} selected={settings.mapColors} label={(c) => MAP_COLOR_LABELS[c]} onSelect={(mapColors) => onChange({ ...settings, mapColors })} />
      <Choice<Units> title="Distances" entries={["Metric", "Imperial"]} selected={settings.units} label={(u) => UNIT_LABELS[u]} onSelect={(units) => onChange({ ...settings, units })} />

      <Divider />
      <Heading text="Directions" />
      <Toggle title="Voice guidance" subtitle="Speak turns while navigating" checked={settings.voiceGuidance} onChange={(voiceGuidance) => onChange({ ...settings, voiceGuidance })} />
      <div style={{ padding: "0 8px" }}>
        <ListItem headline="Vehicle" supporting={vehicleLabel(settings.vehicle)} trail={<Chevron />} onClick={() => setPage("vehicle")} />
      </div>
      <Toggle title="Avoid highways" subtitle="Driving" checked={settings.avoidHighways} onChange={(avoidHighways) => onChange({ ...settings, avoidHighways })} />
      <Toggle title="Avoid tolls" subtitle="Driving" checked={settings.avoidTolls} onChange={(avoidTolls) => onChange({ ...settings, avoidTolls })} />
      <Toggle title="Avoid ferries" checked={settings.avoidFerries} onChange={(avoidFerries) => onChange({ ...settings, avoidFerries })} />

      <Divider />
      <Heading text="Quick buttons" />
      <div style={{ padding: "0 8px" }}>
        <ListItem
          headline="Buttons under the search bar"
          supporting={<span class="ellipsis" style={{ display: "block" }}>{settings.quickButtons.map((id) => quickButton(id)?.label).filter((l) => l).join(", ") || "None"}</span>}
          trail={<Chevron />}
          onClick={() => setPage("quick")}
        />
      </div>

      <Divider />
      <Heading text="Places" />
      {SHORTCUTS.map((s) => {
        const p = shortcuts[s];
        return (
          <div style={{ padding: "0 8px" }}>
            <ListItem
              headline={s}
              supporting={p ? [p.name, p.subtitle].filter((t) => t).join(", ") : "Not set"}
              trail={
                <>
                  <Button kind="text" onClick={() => onSetShortcut(s)}>{p ? "Change" : "Set"}</Button>
                  {p && <Button kind="text" onClick={() => onClearShortcut(s)}>Remove</Button>}
                </>
              }
            />
          </div>
        );
      })}
      <div class="row" style={{ padding: "0 16px" }}>
        <Button kind="text" onClick={onExport}>Export saved places</Button>
        <Button kind="text" onClick={onImport}>Import</Button>
      </div>

      {onClearHistory && (
        <>
          <Divider />
          <Heading text="Privacy" />
          <div style={{ padding: "0 12px 16px" }}>
            <Button kind="text" onClick={onClearHistory}>Clear search history</Button>
          </div>
        </>
      )}
      <div style={{ height: "16px" }} />
    </ModalSheet>
  );
}

/** Which buttons show under the search bar, and in what order: shown ones first. */
function QuickButtonsEditor({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const shown = ids.map(quickButton).filter((b) => b != null);
  const hidden = QUICK_BUTTONS.filter((b) => !ids.includes(b.id));
  const moved = (from: number, to: number) => {
    if (to < 0 || to >= ids.length) return ids;
    const out = [...ids];
    out.splice(to, 0, out.splice(from, 1)[0]);
    return out;
  };
  return (
    <>
      {[...shown, ...hidden].map((b) => {
        const index = ids.indexOf(b.id);
        const on = index >= 0;
        return (
          <div style={{ padding: "0 8px" }}>
            <ListItem
              headline={b.label}
              lead={<Checkbox on={on} />}
              onClick={() => onChange(on ? ids.filter((id) => id !== b.id) : [...ids, b.id])}
              trail={
                on ? (
                  <>
                    <IconButton icon={i("keyboard_arrow_up")} label="Move up" disabled={index === 0} onClick={(e) => { e.stopPropagation(); onChange(moved(index, index - 1)); }} />
                    <IconButton icon={i("keyboard_arrow_down")} label="Move down" disabled={index === ids.length - 1} onClick={(e) => { e.stopPropagation(); onChange(moved(index, index + 1)); }} />
                  </>
                ) : undefined
              }
            />
          </div>
        );
      })}
    </>
  );
}

/** A vehicle slowly turning, or the plain arrow. */
function VehiclePreview({ vehicle }: { vehicle: Vehicle }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const model = vehicleModel(vehicle);
    const c = canvas.current;
    if (!model || !c) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.height = 92 * ratio;
    const ctx = c.getContext("2d")!;
    let frame = 0;
    const draw = (t: number) => {
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, 92, 92);
      model.draw(ctx, 46, 92 * 0.62, 92 / 6.2, ((t / 8000) * 360) % 360, 55);
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [vehicle]);
  if (vehicle === "Arrow") {
    return (
      <svg width="56" height="56" viewBox="0 0 24 24">
        <path d={ARROW_PATH} fill="var(--md-primary)" stroke="#fff" stroke-width="1.6" stroke-linejoin="round" />
      </svg>
    );
  }
  return <canvas ref={canvas} style={{ width: "92px", height: "92px" }} />;
}

export function VehicleGrid({ selected, onSelect }: { selected: Vehicle; onSelect: (v: Vehicle) => void }) {
  return (
    <div class="vehicle-grid" role="radiogroup">
      {VEHICLES.map(([v, label]) => {
        const on = v === selected;
        return (
          <button type="button" role="radio" aria-checked={on} class="col state" style={{ alignItems: "center", gap: "6px", border: "none", background: "none", padding: "4px 0", borderRadius: "20px" }} onClick={() => onSelect(v)}>
            <span
              style={{
                width: "92px",
                height: "92px",
                borderRadius: "20px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: on ? "var(--md-primary-container)" : "var(--md-surface-container-highest)",
                border: on ? "2px solid var(--md-primary)" : "2px solid transparent",
              }}
            >
              <VehiclePreview vehicle={v} />
            </span>
            <span class="label-medium" style={{ color: on ? "var(--md-primary)" : undefined, textAlign: "center" }}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Vehicles to pick from, slowly turning. */
export function VehicleSheet({ selected, onSelect, onDismiss }: { selected: Vehicle; onSelect: (v: Vehicle) => void; onDismiss: () => void }) {
  return (
    <ModalSheet onDismiss={onDismiss}>
      <div class="title-large" style={{ padding: "8px 24px" }}>Your vehicle</div>
      <VehicleGrid selected={selected} onSelect={onSelect} />
      <div style={{ height: "16px" }} />
    </ModalSheet>
  );
}

export const SOURCE_URL = "https://github.com/quirijndubois/material-maps";

// Everything the services and data licenses ask us to show, in one place.
const CREDITS: [string, string, string, string][] = [
  [i("map"), "© OpenStreetMap contributors", "Map data, places, addresses and routes. Available under the Open Database License.", "https://www.openstreetmap.org/copyright"],
  [i("build"), "Improve this map", "Something missing or wrong? Fix it on OpenStreetMap.", "https://www.openstreetmap.org/fixthemap"],
  [i("layers"), "OpenFreeMap · © OpenMapTiles", "Map tiles and the map style.", "https://openfreemap.org"],
  [i("satellite_alt"), "Sentinel-2 cloudless · EOX", "Satellite photos. Sentinel-2 cloudless - https://s2maps.eu by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 & 2017), CC BY 4.0.", "https://s2maps.eu"],
  [i("satellite_alt"), "Beeldmateriaal Nederland · PDOK", "Aerial photos of the Netherlands, this year's and earlier, CC BY 4.0.", "https://www.beeldmateriaal.nl"],
  [i("landscape"), "Terrain Tiles · Mapzen", "Elevation for terrain shading and contour lines, from the Terrain Tiles open dataset on AWS. Includes 3DEP, SRTM, GMTED2010, ETOPO1, EU-DEM and other sources; see their attribution.", "https://github.com/tilezen/joerd/blob/master/docs/attribution.md"],
  [i("hiking"), "Waymarked Trails", "Hiking, cycling and mountain biking routes, © Sarah Hoffmann, CC BY-SA 3.0.", "https://waymarkedtrails.org"],
  [i("directions_railway"), "OpenRailwayMap", "The rail network, CC BY-SA 2.0.", "https://www.openrailwaymap.org"],
  [i("umbrella"), "RainViewer", "Rain radar of the last two hours.", "https://www.rainviewer.com"],
  [i("cloud"), "© EUMETSAT", "Cloud, satellite and lightning pictures from Meteosat Third Generation, via EUMETView.", "https://view.eumetsat.int"],
  [i("air"), "Open-Meteo", "Wind, cloud and storm forecasts from national weather services' models, CC BY 4.0.", "https://open-meteo.com"],
  [i("masks"), "Copernicus Atmosphere Monitoring Service", "Air quality, UV, CO₂ and methane forecasts (CAMS), drawn by ECMWF's charts service, CC BY 4.0. Generated using Copernicus Atmosphere Monitoring Service information; neither the European Commission nor ECMWF is responsible for any use of it.", "https://atmosphere.copernicus.eu"],
  [i("sensors"), "Luchtmeetnet", "Air quality measured at stations in the Netherlands, by RIVM and the provinces.", "https://www.luchtmeetnet.nl"],
  [i("router"), "Sensor.Community", "Particulate matter measured by people's own sensors, ODbL.", "https://sensor.community"],
  [i("height"), "AHN · PDOK", "Elevation of the Netherlands (Actueel Hoogtebestand Nederland), CC0.", "https://www.ahn.nl"],
  [i("grid_on"), "Kadaster · PDOK", "Parcels of the Netherlands (Kadastrale Kaart), CC0.", "https://www.kadaster.nl"],
  [i("subway"), "VersaTiles", "Metro and tram lines in the city-wide view.", "https://versatiles.org"],
  [i("downhill_skiing"), "OpenSnowMap", "Ski slopes, CC BY-SA 2.0.", "https://www.opensnowmap.org"],
  [i("sailing"), "OpenSeaMap", "Sea marks, CC BY-SA 2.0.", "https://www.openseamap.org"],
  [i("directions_walk"), "Valhalla · FOSSGIS", "Driving, cycling and walking routes, served by FOSSGIS e.V.", "https://valhalla1.openstreetmap.de"],
  [i("directions_bus"), "Transitous", "Public transport, departures, search and bus routes on the map. See the data sources and their licenses.", "https://transitous.org/sources/"],
  [i("search"), "Photon by komoot", "Search when Transitous can't be reached.", "https://photon.komoot.io"],
  [i("schedule"), "Nominatim · Overpass API", "Opening hours, phone numbers and websites from OpenStreetMap, kinds of places nearby, and AED and bike repair pins.", "https://nominatim.org"],
  [i("menu_book"), "Wikipedia · Wikimedia Commons", "Descriptions and photos of places, and articles on the map. Text under CC BY-SA; photos under their own licenses.", "https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use"],
];

/** The libraries this web version is built with, and their licenses. */
const LIBRARIES: [string, string, string][] = [
  ["MapLibre GL JS", "BSD 3-Clause", "https://github.com/maplibre/maplibre-gl-js"],
  ["Preact", "MIT", "https://preactjs.com"],
  ["Material Color Utilities", "Apache 2.0", "https://github.com/material-foundation/material-color-utilities"],
  ["Material Symbols", "Apache 2.0", "https://fonts.google.com/icons"],
  ["Roboto", "OFL 1.1", "https://fonts.google.com/specimen/Roboto"],
  ["@mapbox/vector-tile and pbf", "BSD 3-Clause", "https://github.com/mapbox/vector-tile-js"],
];

function CreditRow({ icon, title, text, url }: { icon: string; title: string; text: string; url: string }) {
  return <ListItem headline={title} supporting={text} lead={<Icon path={icon} />} trail={<Icon path={i("open_in_new")} size={18} />} onClick={() => openUrl(url)} class="three-line" />;
}

export function CreditsSheet({ onDismiss }: { onDismiss: () => void }) {
  const [licenses, setLicenses] = useState(false);
  return (
    <ModalSheet onDismiss={onDismiss}>
      {licenses ? (
        <>
          <div class="row" style={{ padding: "0 8px" }}>
            <IconButton icon={i("arrow_back")} label="Back" onClick={() => setLicenses(false)} />
            <span class="title-large">Open source licenses</span>
          </div>
          {LIBRARIES.map(([name, license, url]) => <CreditRow icon={i("code")} title={name} text={license} url={url} />)}
        </>
      ) : (
        <>
          <div class="title-large" style={{ padding: "0 24px" }}>Material Maps {__APP_VERSION__}</div>
          <div class="body-medium variant" style={{ padding: "4px 24px" }}>Free software under the GNU GPL v3.</div>
          <CreditRow icon={i("code")} title="Source code" text="github.com/quirijndubois/material-maps" url={SOURCE_URL} />
          <Divider />
          <div class="title-small primary-text" style={{ padding: "8px 24px" }}>Data and services</div>
          {CREDITS.map(([icon, title, text, url]) => <CreditRow icon={icon} title={title} text={text} url={url} />)}
          <Divider />
          <ListItem headline="Open source licenses" supporting="The libraries this app is built with" lead={<Icon path={i("info")} />} onClick={() => setLicenses(true)} />
        </>
      )}
      <div style={{ height: "16px" }} />
    </ModalSheet>
  );
}

/** The small "i" on the map that opens [CreditsSheet]. */
export function CreditsButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" class="icon-btn credits-btn" onClick={onClick} aria-label="Credits and licenses" title="Credits and licenses">
      <span>
        <Icon path={i("info")} size={18} />
      </span>
    </button>
  );
}
