import { clamp, toDegrees, toRadians, type Bounds, type LatLng, ll } from "./geo";
import { httpJson } from "./http";
import { load, save } from "./storage";

/**
 * The last few hours, in ten-minute steps, for the radar and satellite overlays to share one
 * slider: rain from RainViewer, clouds and lightning from EUMETSAT.
 */
export const RecentTimes = {
  STEP: 600,
  /** Oldest first, in epoch seconds, ending at the latest whole ten minutes. Three hours back. */
  now(): number[] {
    const end = Math.floor(Date.now() / 1000 / this.STEP) * this.STEP;
    return Array.from({ length: 19 }, (_, k) => end - (18 - k) * this.STEP);
  },
};

/**
 * Pictures from Meteosat Third Generation on EUMETSAT's public map server: clouds in infrared
 * (so also at night), the earth as it looks, and the Lightning Imager's flash areas. The
 * server picks the picture nearest to the time asked for, so the last steps repeat the latest
 * one until a newer one is out.
 */
export const Satellite = {
  HOST: "view.eumetsat.int",
  INFRARED: "mtg_fd:ir105_hrfi",

  layer(overlay: string): string | null {
    switch (overlay) {
      case "Clouds": return this.INFRARED;
      case "LiveSatellite": return "mtg_fd:rgb_geocolour";
      case "Lightning": return "mtg_fd:li_afa";
      default: return null;
    }
  },

  tiles(layer: string, time: number): string {
    return (
      `https://${this.HOST}/geoserver/ows?service=WMS&version=1.3.0&request=GetMap&layers=${layer}&styles=` +
      `&crs=EPSG:3857&bbox={bbox-epsg-3857}&width=256&height=256&format=image/png&transparent=true` +
      `&time=${new Date(time * 1000).toISOString().replace(".000", "")}`
    );
  },
};

/** RGBA, each 0 to 255. */
export type Rgba = [number, number, number, number];

export function parseHex(hex: string): Rgba {
  const h = hex.replace("#", "");
  if (h.length === 8) return [parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), parseInt(h.slice(6, 8), 16), parseInt(h.slice(0, 2), 16)];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 255];
}

export const rgbaCss = (c: Rgba, minAlpha = 0) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(c[3] / 255, minAlpha)})`;

/** A color scale: colors at values, blended in between. */
export class Scale {
  constructor(readonly unit: string, readonly stops: [number, Rgba][]) {}

  color(v: number): Rgba {
    if (Number.isNaN(v)) return [0, 0, 0, 0];
    const s = this.stops;
    if (v <= s[0][0]) return s[0][1];
    for (let k = 1; k < s.length; k++) {
      const [b, cb] = s[k];
      if (v <= b) {
        const [a, ca] = s[k - 1];
        const t = (v - a) / (b - a);
        return [0, 1, 2, 3].map((c) => Math.round(ca[c] + (cb[c] - ca[c]) * t)) as Rgba;
      }
    }
    return s[s.length - 1][1];
  }
}

/** ARGB hex, as the app writes them. */
const argb = (hex: string): Rgba => parseHex(hex);

/**
 * What a forecast overlay shows: [variable] from Open-Meteo's weather model, drawn in [scale].
 * Without a scale, it's fitted to the values loaded.
 */
export interface FieldSpec {
  variable: string;
  label: string;
  scale: Scale | null;
  unit: string;
}

/** Particulate matter in µg/m³, by the European index bands, for the sensor dots too. */
const EAQI = ["#FF50F0E6", "#FF50CCAA", "#FFF0E641", "#FFFF5050", "#FF960032", "#FF7D2181"].map(argb);
export const PM25_SCALE = new Scale("µg/m³", [0, 10, 20, 25, 50, 75].map((v, k) => [v, EAQI[k]]));

/** Dark blue through green to yellow, for scales fitted to the values. */
const FITTED = ["#FF440154", "#FF3B528B", "#FF21918C", "#FF5EC962", "#FFFDE725"].map(argb);

/** Wind speed in km/h, for the arrows. */
export const WIND_SCALE = new Scale("km/h", [
  [0, argb("#FF81D4FA")], [15, argb("#FF4CAF50")], [30, argb("#FFFFEB3B")], [50, argb("#FFFF9800")], [75, argb("#FFF44336")], [100, argb("#FF9C27B0")],
]);

export function fieldOf(overlay: string): FieldSpec | null {
  switch (overlay) {
    case "Wind": return { variable: "wind_speed_10m", label: "Wind", scale: WIND_SCALE, unit: "km/h" };
    case "CloudForecast":
      return { variable: "cloud_cover", label: "Cloud cover", scale: new Scale("%", [[0, argb("#00607D8B")], [100, argb("#D0607D8B")]]), unit: "%" };
    case "Storms":
      return {
        variable: "cape",
        label: "Storm energy (CAPE)",
        scale: new Scale("J/kg", [[100, argb("#00FFEB3B")], [400, argb("#99FFEB3B")], [1000, argb("#B3FF9800")], [2000, argb("#C0F44336")], [3500, argb("#CC9C27B0")]]),
        unit: "J/kg",
      };
    default: return null;
  }
}

/** The hours the forecast slider steps through: half a day back to three days ahead. */
export const ForecastTimes = {
  now(): number[] {
    const hour = Math.floor(Date.now() / 1000 / 3600) * 3600;
    return Array.from({ length: 85 }, (_, k) => hour + (k - 12) * 3600);
  },
};

/**
 * Air quality, CO₂ and methane forecasts from the Copernicus Atmosphere Monitoring Service
 * (CAMS), drawn by ECMWF's public chart server at the models' own detail: hourly for Europe,
 * every three hours worldwide. It only has pictures for exactly those times.
 */
export const Cams = {
  HOST: "eccharts.ecmwf.int",

  layer(overlay: string): { name: string; hours: number } | null {
    switch (overlay) {
      case "Pm25": return { name: "composition_europe_pm2p5_forecast_surface", hours: 1 };
      case "Pm10": return { name: "composition_europe_pm10_forecast_surface", hours: 1 };
      case "No2": return { name: "composition_europe_no2_forecast_surface", hours: 1 };
      case "Ozone": return { name: "composition_europe_o3_forecast_surface", hours: 1 };
      case "Dust": return { name: "composition_europe_dust_forecast_surface", hours: 1 };
      case "Uv": return { name: "composition_uvindex", hours: 3 };
      case "Co2": return { name: "composition_co2_surface", hours: 3 };
      case "Methane": return { name: "composition_ch4_surface", hours: 3 };
      default: return null;
    }
  },

  /** The picture time for [time]: the last one the layer has. */
  frameTime: (layer: { hours: number }, time: number) => Math.floor(time / (layer.hours * 3600)) * layer.hours * 3600,

  tiles(layer: { name: string }, time: number): string {
    return (
      `https://${this.HOST}/wms/?token=public&service=WMS&version=1.3.0&request=GetMap&layers=${layer.name}&styles=` +
      `&crs=EPSG:3857&bbox={bbox-epsg-3857}&width=256&height=256&format=image/png&transparent=true` +
      `&time=${new Date(time * 1000).toISOString().replace(".000", "")}`
    );
  },
};

const mercatorY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + toRadians(clamp(lat, -85, 85)) / 2));
const latitude = (y: number) => toDegrees(2 * Math.atan(Math.exp(y)) - Math.PI / 2);

/** The points a forecast was asked for: [cols] by [rows], evenly spaced on the map. */
export class Grid {
  readonly points: LatLng[];
  private readonly top: number;
  private readonly bottom: number;

  constructor(readonly cols: number, readonly rows: number, readonly west: number, readonly east: number, readonly north: number, readonly south: number) {
    this.top = mercatorY(north);
    this.bottom = mercatorY(south);
    // Row by row from the north-west.
    this.points = [];
    for (let r = 0; r < rows; r++) {
      const lat = latitude(this.top + ((this.bottom - this.top) * r) / (rows - 1));
      for (let c = 0; c < cols; c++) this.points.push(ll(lat, west + ((east - west) * c) / (cols - 1)));
    }
  }

  /** Corners for an image over it: top left, top right, bottom right, bottom left. */
  get quad(): [[number, number], [number, number], [number, number], [number, number]] {
    return [[this.west, this.north], [this.east, this.north], [this.east, this.south], [this.west, this.south]];
  }

  /** How much wider than tall it is on the map. */
  get aspect() {
    return clamp(toRadians(this.east - this.west) / (this.top - this.bottom), 0.2, 5);
  }

  /** About 300 points, spread to fit the area's shape. */
  static over(area: Bounds): Grid {
    const width = toRadians(area.east - area.west);
    const height = mercatorY(area.north) - mercatorY(area.south);
    const aspect = clamp(width / height, 0.2, 5);
    const cols = clamp(Math.round(Math.sqrt(300 * aspect)), 4, 40);
    const rows = clamp(Math.floor(300 / cols), 4, 40);
    return new Grid(cols, rows, area.west, area.east, area.north, area.south);
  }
}

/** Hourly values per variable, per hour, per [Grid] point; NaN where the model has none. */
export class Forecast {
  constructor(readonly grid: Grid, readonly times: number[], readonly values: Map<string, Float32Array[]>) {}

  /** For scales fitted to the values: the lowest and highest of [variable] at any hour. */
  range(variable: string): [number, number] | null {
    let lo = Infinity;
    let hi = -Infinity;
    for (const hour of this.values.get(variable) ?? []) {
      for (const v of hour) {
        if (Number.isNaN(v)) continue;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    return lo <= hi ? [lo, hi] : null;
  }

  scale(spec: FieldSpec): Scale | null {
    if (spec.scale) return spec.scale;
    const range = this.range(spec.variable);
    if (!range) return null;
    const span = range[1] - range[0] || 1;
    return new Scale(spec.unit, FITTED.map((c, k) => [range[0] + (span * k) / (FITTED.length - 1), c]));
  }

  /** [variable] at [hour] as a picture to lay over [Grid.quad], smoothly blended between points. */
  picture(spec: FieldSpec, hour: number): HTMLCanvasElement | null {
    const scale = this.scale(spec);
    const grid = this.values.get(spec.variable)?.[hour];
    if (!scale || !grid) return null;
    const { cols, rows } = this.grid;
    const w = clamp(Math.round(Math.sqrt(256 * 256 * this.grid.aspect)), 64, 512);
    const h = clamp(Math.floor((256 * 256) / w), 64, 512);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    const image = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const gy = (y / (h - 1)) * (rows - 1);
      const r0 = Math.min(Math.floor(gy), rows - 2);
      const ty = gy - r0;
      for (let x = 0; x < w; x++) {
        const gx = (x / (w - 1)) * (cols - 1);
        const c0 = Math.min(Math.floor(gx), cols - 2);
        const tx = gx - c0;
        const a = grid[r0 * cols + c0];
        const b = grid[r0 * cols + c0 + 1];
        const c = grid[(r0 + 1) * cols + c0];
        const d = grid[(r0 + 1) * cols + c0 + 1];
        // At the edge of what the model covers: the nearest point, if it has a value.
        const v = [a, b, c, d].some(Number.isNaN)
          ? grid[(r0 + Math.round(ty)) * cols + c0 + Math.round(tx)]
          : (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
        const color = scale.color(v);
        image.data.set(color, (y * w + x) * 4);
      }
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  }
}

/**
 * Weather forecasts from Open-Meteo (https://open-meteo.com), free for apps like this one, from
 * the national weather services' models. Asked for a grid of points over the area, for the
 * [ForecastTimes].
 */
export const OpenMeteo = {
  async forecast(overlays: string[], area: Bounds, signal?: AbortSignal): Promise<Forecast | null> {
    const specs = overlays.map(fieldOf).filter((s): s is FieldSpec => s != null);
    if (!specs.length) return null;
    const grid = Grid.over(area);
    const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
    const format = (t: number) => new Date(t).toISOString().slice(0, 16);
    const window = `&start_hour=${format(hour - 12 * 3_600_000)}&end_hour=${format(hour + 72 * 3_600_000)}&timeformat=unixtime`;
    const coords =
      `latitude=${grid.points.map((p) => p.lat.toFixed(4)).join(",")}` + `&longitude=${grid.points.map((p) => p.lon.toFixed(4)).join(",")}`;
    const variables = new Set(specs.map((s) => s.variable));
    if (overlays.includes("Wind")) variables.add("wind_direction_10m");
    const answer: any = await httpJson(`https://api.open-meteo.com/v1/forecast?${coords}&hourly=${[...variables].join(",")}${window}`, 30_000, signal);
    const locations: any[] = Array.isArray(answer) ? answer : [answer];
    const values = new Map<string, Float32Array[]>();
    let times: number[] | null = null;
    locations.forEach((location, p) => {
      const hourly = location.hourly;
      times ??= hourly.time;
      for (const [key, series] of Object.entries(hourly) as [string, (number | null)[]][]) {
        if (key === "time") continue;
        let table = values.get(key);
        if (!table) {
          table = Array.from({ length: series.length }, () => new Float32Array(grid.points.length).fill(NaN));
          values.set(key, table);
        }
        for (let h = 0; h < Math.min(series.length, table.length); h++) table[h][p] = series[h] == null ? NaN : (series[h] as number);
      }
    });
    return times ? new Forecast(grid, times, values) : null;
  },
};

/** A measurement at a place, as a colored dot with its value. */
export interface Reading {
  lat: number;
  lon: number;
  text: string;
  color: string;
}

const hexOf = (c: Rgba) => `#${c.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/**
 * The Dutch air quality network (https://www.luchtmeetnet.nl): the latest Luchtkwaliteitsindex,
 * 1 (good) to 11 (very bad), at each station. Where the stations are rarely changes, so that's
 * kept in the browser.
 */
export const Luchtmeetnet = {
  API: "https://api.luchtmeetnet.nl/open_api",
  /** The index's colors, from good to very bad. */
  COLORS: ["#0020C5", "#006DFE", "#00ABFE", "#FEFE00", "#FFD100", "#FFA200", "#FF5900", "#E60000", "#AF0000", "#7D0000", "#962C82"],

  async latest(): Promise<Reading[]> {
    const end = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
    const start = new Date(end.getTime() - 3 * 3_600_000);
    const iso = (d: Date) => d.toISOString().replace(".000", "");
    const newest = new Map<string, number>();
    let page = 1;
    let last = 1;
    while (page <= last && page <= 20) {
      const json: any = await httpJson(
        `${this.API}/lki?start=${iso(start)}&end=${iso(end)}&order_by=timestamp_measured&order_direction=desc&station_number=&page=${page}`,
      );
      last = json?.pagination?.last_page ?? 1;
      const data: any[] = json?.data ?? [];
      if (!data.length) break;
      // Newest first, so the first value for each station is its latest.
      for (const d of data) if (!newest.has(d.station_number)) newest.set(d.station_number, d.value);
      page++;
    }
    const places = await this.stations([...newest.keys()]);
    const out: Reading[] = [];
    for (const [number, index] of newest) {
      const at = places.get(number);
      if (at) out.push({ lat: at.lat, lon: at.lon, text: String(index), color: this.COLORS[clamp(index - 1, 0, this.COLORS.length - 1)] });
    }
    return out;
  },

  /** Where each of [numbers] is, from the browser where known, else asked for and kept. */
  async stations(numbers: string[]): Promise<Map<string, LatLng>> {
    const known = load<Record<string, [number, number]>>("luchtmeetnet-stations", {});
    const missing = numbers.filter((n) => !known[n]);
    let next = 0;
    let found = false;
    await Promise.all(
      Array.from({ length: Math.min(6, missing.length) }, async () => {
        while (next < missing.length) {
          const number = missing[next++];
          try {
            const c = (await httpJson<any>(`${this.API}/stations/${number}`)).data.geometry.coordinates;
            known[number] = [c[0], c[1]];
            found = true;
          } catch {
            // Left out this time.
          }
        }
      }),
    );
    if (found) save("luchtmeetnet-stations", known);
    return new Map(numbers.filter((n) => known[n]).map((n) => [n, ll(known[n][1], known[n][0])]));
  },
};

/**
 * Sensor.Community (https://sensor.community): particulate sensors run by people at home, the
 * world over, averaged over the last five minutes. It comes as one file of every sensor.
 */
export const SensorCommunity = {
  URL: "https://data.sensor.community/static/v2/data.dust.min.json",

  /** Every sensor's PM2.5 in µg/m³. */
  async all(): Promise<{ lat: Float64Array; lon: Float64Array; pm25: Float32Array }> {
    const json: any[] = await httpJson(this.URL, 60_000);
    const lat: number[] = [];
    const lon: number[] = [];
    const pm: number[] = [];
    const seen = new Set<number>();
    for (const s of json) {
      const la = parseFloat(s.location?.latitude);
      const lo = parseFloat(s.location?.longitude);
      const id = s.location?.id;
      const value = parseFloat((s.sensordatavalues ?? []).find((v: any) => v.value_type === "P2")?.value);
      // Broken sensors report nonsense; one per spot is plenty.
      if (!Number.isNaN(la) && !Number.isNaN(lo) && value >= 0 && value <= 500 && !seen.has(id)) {
        seen.add(id);
        lat.push(la);
        lon.push(lo);
        pm.push(value);
      }
    }
    return { lat: Float64Array.from(lat), lon: Float64Array.from(lon), pm25: Float32Array.from(pm) };
  },

  readings(sensors: { lat: Float64Array; lon: Float64Array; pm25: Float32Array }, area: Bounds): Reading[] {
    const out: Reading[] = [];
    for (let k = 0; k < sensors.lat.length; k++) {
      const la = sensors.lat[k];
      const lo = sensors.lon[k];
      if (la < area.south || la > area.north || lo < area.west || lo > area.east) continue;
      const v = sensors.pm25[k];
      out.push({ lat: la, lon: lo, text: String(Math.round(v)), color: hexOf(PM25_SCALE.color(v)) });
    }
    return out;
  },
};

/** Rain radar pictures from RainViewer, which is free for apps like this one. */
export const RainRadar = {
  /** Refresh this often: a new picture comes every ten minutes. */
  REFRESH_MS: 5 * 60_000,

  /**
   * The pictures of the last two hours, oldest first: universal blue colors, smoothed, with snow
   * shown. RainViewer no longer has a forecast for free.
   */
  async frames(): Promise<{ time: number; tiles: string }[]> {
    const json: any = await httpJson("https://api.rainviewer.com/public/weather-maps.json");
    const host = json?.host;
    if (!host) return [];
    return (json?.radar?.past ?? [])
      .filter((f: any) => f.path)
      .map((f: any) => ({ time: f.time, tiles: `${host}${f.path}/256/{z}/{x}/{y}/2/1_1.png` }))
      .sort((a: any, b: any) => a.time - b.time);
  },
};
