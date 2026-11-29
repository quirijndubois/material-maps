import { Map as MapLibre } from "maplibre-gl";
import { useEffect, useState } from "preact/hooks";
import { Icon, i } from "../icons";
import type { Progress as LoadingProgress } from "../loading";
import { GROUP_LABELS, OVERLAYS, type OverlayGroup } from "../overlays";
import { AERIAL_YEARS, MAP_STYLES, type MapStyle, type Settings } from "../settings";
import { load, save } from "../storage";
import { rgbaCss, type Scale } from "../weather";
import { FilterChip, IconButton, ModalSheet, Progress } from "./common";

/** The kinds of layers, each with the groups of overlays in it. */
const CATEGORIES: { label: string; icon: string; groups: OverlayGroup[] }[] = [
  { label: "Map", icon: i("map"), groups: ["Details", "Netherlands"] },
  { label: "Transport", icon: i("train"), groups: ["Transport"] },
  { label: "Outdoors", icon: i("hiking"), groups: ["Outdoors"] },
  { label: "Weather", icon: i("cloud"), groups: ["Weather", "Air"] },
  { label: "Places", icon: i("location_on"), groups: ["Places"] },
];

interface Tile {
  label: string;
  note: string | null;
  icon: string;
  on: boolean;
  onChange: (on: boolean) => void;
}

/** Map types and what to show on the map, from the layers button. */
export function LayersSheet({ settings, onChange, onDismiss, dark, previewStyle, previewKey }: {
  settings: Settings;
  onChange: (s: Settings) => void;
  onDismiss: () => void;
  /** For the map type previews: [previewStyle] gives a type's style (null: satellite). */
  dark: boolean;
  previewStyle: (style: MapStyle | null) => Promise<any>;
  /** What the previews look like, so new colors make new ones. */
  previewKey: string;
}) {
  const [category, setCategory] = useState(0);
  const groups = CATEGORIES[category].groups;
  return (
    // Its content is always the same height, and only the layers scroll, so nothing done in it
    // makes it grow or shrink.
    <ModalSheet onDismiss={onDismiss} style={{ height: "80%" }}>
      <div class="col" style={{ height: "100%" }}>
        {/* The map underneath everything, each type shown as it looks. */}
        <div class="row gap-12" style={{ padding: "8px 16px", alignItems: "flex-start" }}>
          {([...(Object.keys(MAP_STYLES) as MapStyle[]), null] as (MapStyle | null)[]).map((style) => {
            const selected = style == null ? settings.satellite : !settings.satellite && settings.mapStyle === style;
            return (
              <MapTypeCard
                label={style ? MAP_STYLES[style].label : "Satellite"}
                style={style}
                selected={selected}
                dark={dark}
                previewStyle={previewStyle}
                previewKey={previewKey}
                onClick={() => onChange(style == null ? { ...settings, satellite: true } : { ...settings, mapStyle: style, satellite: false })}
              />
            );
          })}
        </div>
        {settings.satellite && (
          // Earlier years' aerial photos of the Netherlands, to see how a place has changed.
          <div class="hscroll" style={{ padding: "0 16px" }}>
            {[null, ...AERIAL_YEARS].map((year) => (
              <FilterChip selected={settings.aerialYear === year} onClick={() => onChange({ ...settings, aerialYear: year })}>{year ?? "Latest"}</FilterChip>
            ))}
          </div>
        )}

        {/* What goes on top of it, a kind at a time, picked like in a navigation bar. */}
        <div class="layer-tabs" role="tablist">
          {CATEGORIES.map((c, k) => {
            const count = settings.overlays.filter((id) => c.groups.includes(OVERLAYS.find((o) => o.id === id)!.group)).length;
            return (
              <button type="button" role="tab" aria-selected={k === category} class={`layer-tab ${k === category ? "selected" : ""}`} onClick={() => setCategory(k)}>
                <span class="pill-icon">
                  <Icon path={c.icon} size={22} />
                  {count > 0 && <span class="badge">{count}</span>}
                </span>
                <span class="label-medium" style={{ paddingTop: "4px" }}>{c.label}</span>
              </button>
            );
          })}
          {/* Turns every layer off; there whenever the sheet is, so nothing moves. */}
          <IconButton icon={i("layers_clear")} label="Turn off all layers" disabled={!settings.overlays.length} onClick={() => onChange({ ...settings, overlays: [] })} style={{ alignSelf: "center" }} />
        </div>

        <div class="vscroll grow" style={{ paddingBottom: "24px" }}>
          {groups.map((group) => {
            const details: Tile[] = group !== "Details" ? [] : [
              { label: "Labels", note: "Names on the map", icon: i("text_fields"), on: settings.labels, onChange: (labels) => onChange({ ...settings, labels }) },
              { label: "3D buildings", note: "Tilt to see", icon: i("apartment"), on: settings.buildings3d, onChange: (buildings3d) => onChange({ ...settings, buildings3d }) },
              { label: "Saved places", note: "Your lists", icon: i("bookmarks"), on: settings.showSaved, onChange: (showSaved) => onChange({ ...settings, showSaved }) },
            ];
            const overlays: Tile[] = OVERLAYS.filter((o) => o.group === group).map((o) => ({
              label: o.label,
              note: o.note,
              icon: o.icon,
              on: settings.overlays.includes(o.id),
              onChange: (on) => onChange({ ...settings, overlays: on ? [...settings.overlays, o.id] : settings.overlays.filter((id) => id !== o.id) }),
            }));
            return (
              <>
                {groups.length > 1 ? <div class="label-large primary-text" style={{ padding: "16px 24px 8px" }}>{GROUP_LABELS[group]}</div> : <div style={{ height: "8px" }} />}
                <div class="tiles">
                  {[...details, ...overlays].map((t) => (
                    <button type="button" role="switch" aria-checked={t.on} class={`tile state ${t.on ? "on" : ""}`} onClick={() => t.onChange(!t.on)}>
                      <span class="badge-icon"><Icon path={t.icon} size={22} /></span>
                      <span class="col grow">
                        <span class="label-large ellipsis">{t.label}</span>
                        {t.note && <span class="body-small note ellipsis">{t.note}</span>}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            );
          })}
        </div>
      </div>
    </ModalSheet>
  );
}

/** A sketch of a map type's colors (land, water, roads), until the real picture is ready. */
function MapSwatch({ style, dark }: { style: MapStyle | null; dark: boolean }) {
  const [land, water, road] =
    style == null ? ["#55603F", "#243848", "#9A9A88"]
    : dark ? ["var(--md-surface-container)", "var(--md-surface-container-highest)", "var(--md-outline)"]
    : style === "Minimal" ? ["#F2F3F0", "#C8D0D4", "#FFFFFF"]
    : ["#F2EFE9", "#AAD3DF", "#F7D98B"];
  return (
    <svg class="swatch" viewBox="0 0 150 100" preserveAspectRatio="none">
      <rect width="150" height="100" fill={land} />
      <path d="M0 62 C45 55 67 80 105 100 L0 100 Z" fill={water} />
      <line x1="15" y1="0" x2="112" y2="70" stroke={road} stroke-width="9" stroke-linecap="round" />
      <line x1="150" y1="20" x2="45" y2="45" stroke={road} stroke-width="6" stroke-linecap="round" />
    </svg>
  );
}

/** Pictures of the map in each type, kept so the sheet opens with them, by type and look. */
const previews = new Map<string, string>();
/** Bump when the previews change, so older ones kept in the browser are made again. */
const PREVIEW_VERSION = 1;

/**
 * A picture of the map in [style] (null: satellite), always of the same place: central
 * Amsterdam, from the IJ over the canals to the Vondelpark, where the types differ most. Drawn
 * off screen the first time and kept in the browser after that.
 */
function useMapPreview(style: MapStyle | null, previewKey: string, styleFor: (s: MapStyle | null) => Promise<any>): string | null {
  const key = `preview-v${PREVIEW_VERSION}-${style ?? "satellite"}-${style ? previewKey : "photo"}`;
  const [image, setImage] = useState<string | null>(() => previews.get(key) ?? load<string | null>(key, null));
  useEffect(() => {
    if (image) return;
    let cancelled = false;
    let map: MapLibre | null = null;
    (async () => {
      const spec = await styleFor(style).catch(() => null);
      if (!spec || cancelled) return;
      const container = document.createElement("div");
      // Drawn twice the size at half the scale, so names come out small, as on a big map.
      container.style.cssText = "position:fixed;left:-10000px;top:0;width:270px;height:180px;";
      document.body.appendChild(container);
      map = new MapLibre({
        container,
        style: spec,
        center: [4.88, 52.3615],
        zoom: 12.3,
        interactive: false,
        attributionControl: false,
        pixelRatio: 1,
        canvasContextAttributes: { preserveDrawingBuffer: true },
      } as any);
      map.once("idle", () => {
        if (cancelled || !map) return;
        try {
          const url = map.getCanvas().toDataURL("image/webp", 0.85);
          previews.set(key, url);
          save(key, url);
          setImage(url);
        } catch {
          // Left as the sketch.
        }
        map.remove();
        container.remove();
        map = null;
      });
    })();
    return () => {
      cancelled = true;
      if (map) {
        const container = map.getContainer();
        map.remove();
        container.remove();
      }
    };
  }, [key]);
  return image;
}

/** A map type: a picture of the map in it and its name, outlined when it's the one shown. */
function MapTypeCard({ label, style, selected, dark, previewStyle, previewKey, onClick }: {
  label: string;
  style: MapStyle | null;
  selected: boolean;
  dark: boolean;
  previewStyle: (s: MapStyle | null) => Promise<any>;
  previewKey: string;
  onClick: () => void;
}) {
  const image = useMapPreview(style, previewKey, previewStyle);
  return (
    <button type="button" role="radio" aria-checked={selected} class={`map-type ${selected ? "selected" : ""}`} onClick={onClick}>
      <span class="preview">
        <MapSwatch style={style} dark={dark} />
        {image && <img src={image} alt="" />}
      </span>
      <span class="label-large" style={{ paddingTop: "6px", color: selected ? "var(--md-primary)" : "var(--md-on-surface-variant)" }}>{label}</span>
    </button>
  );
}

/** What the overlays are loading, and how far along it is. */
export function LoadingPill({ loading }: { loading: Record<string, LoadingProgress> }) {
  const all = Object.values(loading);
  const started = all.reduce((s, p) => s + p.started, 0);
  const finished = all.reduce((s, p) => s + p.finished, 0);
  return (
    <div class="pill" role="status">
      <div class="label-medium variant ellipsis">
        Loading {Object.keys(loading).sort().join(", ")}
        {started > 1 ? `  ·  ${finished}/${started}` : ""}
      </div>
      <Progress value={started > 1 ? finished / started : undefined} style={{ marginTop: "6px" }} />
    </div>
  );
}

/** What a forecast's colors mean: its name, the colors, and the values at either end. */
function Legend({ label, scale }: { label: string; scale: Scale }) {
  const value = (v: number) => (v !== 0 && Math.abs(v) < 10 ? v.toFixed(1) : String(Math.round(v)));
  const unit = scale.unit ? ` ${scale.unit}` : "";
  return (
    <div class="col" style={{ paddingTop: "6px" }}>
      <span class="label-small variant ellipsis">
        {label} · {value(scale.stops[0][0])}–{value(scale.stops[scale.stops.length - 1][0])}
        {unit}
      </span>
      <div class="legend-bar" style={{ background: `linear-gradient(to right, ${scale.stops.map(([, c]) => rgbaCss(c, 0.35)).join(", ")})` }} />
    </div>
  );
}

/** Steps through [times] (epoch seconds), shown as clock times, with a color key for each of [legends] above. */
export function TimeSlider({ times, index, onIndex, withDay, legends = [] }: {
  times: number[];
  index: number;
  onIndex: (k: number) => void;
  withDay: boolean;
  legends?: [string, Scale][];
}) {
  const time = times[index];
  const format = new Intl.DateTimeFormat(undefined, withDay ? { weekday: "short", hour: "2-digit", minute: "2-digit" } : { hour: "2-digit", minute: "2-digit" });
  const max = Math.max(times.length - 1, 1);
  return (
    <div class="pill" style={{ borderRadius: legends.length ? "20px" : "28px", padding: "4px 16px" }}>
      {legends.map(([label, scale]) => <Legend label={label} scale={scale} />)}
      <div class="row">
        <input
          type="range"
          class="slider grow"
          min={0}
          max={max}
          step={1}
          value={Math.max(index, 0)}
          aria-label="Time"
          style={{ "--fill": `${(Math.max(index, 0) / max) * 100}%` } as any}
          onInput={(e) => onIndex(Math.min(Math.max(Math.round(+e.currentTarget.value), 0), times.length - 1))}
        />
        <span class="label-large" style={{ paddingLeft: "12px", whiteSpace: "nowrap" }}>{time != null ? format.format(new Date(time * 1000)) : ""}</span>
      </div>
    </div>
  );
}
