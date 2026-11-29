import { Marker, type Map as MapLibre } from "maplibre-gl";
import { drawIcon } from "../icons";
import type { Place } from "../places";
import { ARROW_PATH, GROW_FROM_ZOOM, MAX_GROWTH, VEHICLE_SCALE, type Model } from "../vehicles";
import { PIN_HEAD, PIN_HEIGHT, PIN_STEM, PoiIcons } from "./poiIcons";

/**
 * The user on the map: the blue dot with a heading cone normally; a direction arrow, or the
 * chosen vehicle in 3D, while navigating.
 */
export class UserMarker {
  readonly marker: Marker;
  private readonly cone: HTMLDivElement;
  private readonly dot: HTMLDivElement;
  private readonly arrow: SVGSVGElement;
  private readonly canvas: HTMLCanvasElement;
  private shown = false;

  constructor(private readonly map: MapLibre) {
    const el = document.createElement("div");
    el.className = "me";
    el.innerHTML =
      `<div class="cone"></div><div class="dot"></div>` +
      `<svg class="arrow" viewBox="0 0 24 24"><path d="${ARROW_PATH}" fill="var(--md-primary)" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>` +
      `<canvas></canvas>`;
    this.cone = el.querySelector(".cone")!;
    this.dot = el.querySelector(".dot")!;
    this.arrow = el.querySelector(".arrow")!;
    this.canvas = el.querySelector("canvas")!;
    this.marker = new Marker({ element: el, pitchAlignment: "viewport", rotationAlignment: "viewport" });
  }

  /**
   * Places it at [lon], [lat]: [heading] is where it points in degrees from north (null: no
   * cone), [mode] how it looks.
   */
  update(lon: number, lat: number, heading: number | null, mode: "dot" | "arrow" | "vehicle", model: Model | null) {
    if (!this.shown) {
      this.marker.setLngLat([lon, lat]).addTo(this.map);
      this.shown = true;
    } else this.marker.setLngLat([lon, lat]);
    const bearing = this.map.getBearing();
    const pitch = this.map.getPitch();
    const turn = (heading ?? bearing) - bearing;
    this.cone.style.display = mode === "dot" && heading != null ? "" : "none";
    this.cone.style.transform = `rotate(${turn}deg)`;
    this.dot.style.display = mode === "dot" ? "" : "none";
    this.arrow.style.display = mode === "arrow" ? "" : "none";
    // Lying on the road, turned where it's going.
    this.arrow.style.transform = `rotateX(${pitch}deg) rotate(${turn}deg)`;
    this.canvas.style.display = mode === "vehicle" && model ? "" : "none";
    if (mode === "vehicle" && model) {
      const ratio = window.devicePixelRatio || 1;
      const size = 340;
      if (this.canvas.width !== size * ratio) {
        this.canvas.width = this.canvas.height = size * ratio;
        this.canvas.style.width = this.canvas.style.height = `${size}px`;
      }
      const ctx = this.canvas.getContext("2d")!;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, size, size);
      // Fixed on screen from afar; closer in it grows with the map, only slower.
      const grow = Math.min(Math.pow(2, Math.max(this.map.getZoom() - GROW_FROM_ZOOM, 0) * 0.5), MAX_GROWTH);
      model.draw(ctx, size / 2, size / 2, VEHICLE_SCALE * grow, turn, pitch, 3 * grow);
    }
  }

  hide() {
    if (this.shown) this.marker.remove();
    this.shown = false;
  }
}

/**
 * The pin on the selected place: a round head in its kind's color with its icon (or the accent
 * with a dot), on a thin stem. For a place with an icon on the map it grows out of that icon,
 * then rises onto its stem once the map has stopped moving; closed, it goes back down.
 */
export class SelectedPin {
  private marker: Marker | null = null;
  private place: Place | null = null;

  constructor(private readonly map: MapLibre) {}

  show(place: Place | null, accent: string) {
    const old = this.marker;
    const oldPlace = this.place;
    this.place = place;
    if (old) {
      // Back down and into its icon, which shows again underneath.
      old.getElement().classList.remove("risen");
      old.getElement().classList.add("closing");
      setTimeout(() => old.remove(), 220);
      if (oldPlace) PoiIcons.hide(this.map, null);
    }
    this.marker = null;
    if (!place) return;
    const badge = PoiIcons.forPlace(place);
    const el = document.createElement("div");
    el.className = `selected-pin ${badge ? "from-icon" : "drop"}`;
    const color = badge?.color ?? accent;
    el.style.setProperty("--pin-color", color);
    el.innerHTML = `<div class="stem"></div><div class="head"><canvas></canvas></div>`;
    const canvas = el.querySelector("canvas")!;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = canvas.height = PIN_HEAD * ratio;
    canvas.style.width = canvas.style.height = `${PIN_HEAD}px`;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    if (badge) drawIcon(ctx, badge.icon, (PIN_HEAD - 20) / 2 * ratio, (PIN_HEAD - 20) / 2 * ratio, 20 * ratio);
    else {
      ctx.beginPath();
      ctx.arc((PIN_HEAD / 2) * ratio, (PIN_HEAD / 2) * ratio, 5 * ratio, 0, Math.PI * 2);
      ctx.fill();
    }
    el.style.setProperty("--pin-head", `${PIN_HEAD}px`);
    el.style.setProperty("--pin-height", `${PIN_HEIGHT}px`);
    el.style.setProperty("--pin-stem", `${PIN_STEM}px`);
    const marker = new Marker({ element: el, anchor: "bottom" }).setLngLat([place.lon, place.lat]).addTo(this.map);
    this.marker = marker;
    // The map only takes the place's own icon away once it's still.
    const rise = () => {
      if (this.marker !== marker) return;
      if (badge) PoiIcons.hide(this.map, place);
      setTimeout(() => this.marker === marker && el.classList.add("risen"), badge ? 160 : 0);
    };
    requestAnimationFrame(() => el.classList.add("grown"));
    setTimeout(() => (this.map.isMoving() ? this.map.once("moveend", rise) : rise()), 80);
  }
}
