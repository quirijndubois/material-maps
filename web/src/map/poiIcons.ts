import type { Map as MapLibre } from "maplibre-gl";
import { drawIcon, i } from "../icons";
import type { Place } from "../places";

type Kind = "Food" | "Shopping" | "Lodging" | "Culture" | "Nature" | "Health" | "Transport" | "Services";
const KIND_COLORS: Record<Kind, string> = {
  Food: "#E8710A",
  Shopping: "#1A73E8",
  Lodging: "#D01884",
  Culture: "#12A4AF",
  Nature: "#1E8E3E",
  Health: "#D93025",
  Transport: "#4D5DC4",
  Services: "#5F6368",
};

/** [color] softened a little towards white. */
function pastel(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * 0.28);
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => mix(c).toString(16).padStart(2, "0")).join("")}`;
}

const ICONS = new Map<string, [Kind, string]>();
const put = (kind: Kind, icon: string, ...names: string[]) => names.forEach((n) => ICONS.set(n, [kind, icon]));
put("Food", i("restaurant-fill"), "restaurant");
put("Food", i("local_cafe-fill"), "cafe");
put("Food", i("fastfood-fill"), "fast_food");
put("Food", i("local_bar-fill"), "bar");
put("Food", i("sports_bar-fill"), "beer");
put("Food", i("icecream-fill"), "ice_cream");
put("Food", i("bakery_dining-fill"), "bakery");
put("Food", i("set_meal-fill"), "butcher", "sushi");
put("Shopping", i("storefront-fill"), "shop", "commercial");
put("Shopping", i("grocery-fill"), "grocery");
put("Shopping", i("liquor-fill"), "alcohol_shop");
put("Shopping", i("checkroom-fill"), "clothing_store");
put("Shopping", i("local_florist-fill"), "florist");
put("Shopping", i("chair-fill"), "furniture");
put("Shopping", i("featured_seasonal_and_gifts-fill"), "gift");
put("Shopping", i("content_cut-fill"), "hairdresser");
put("Shopping", i("local_laundry_service-fill"), "laundry");
put("Lodging", i("hotel-fill"), "lodging");
put("Lodging", i("cabin-fill"), "campsite", "shelter");
put("Culture", i("museum-fill"), "museum");
put("Culture", i("palette-fill"), "art_gallery");
put("Culture", i("photo_camera-fill"), "attraction");
put("Culture", i("theater_comedy-fill"), "theatre");
put("Culture", i("movie-fill"), "cinema");
put("Culture", i("music_note-fill"), "music");
put("Culture", i("castle-fill"), "castle");
put("Culture", i("fort-fill"), "monument");
put("Culture", i("attractions-fill"), "amusement_park");
put("Culture", i("pets-fill"), "zoo", "aquarium");
put("Nature", i("park-fill"), "park");
put("Nature", i("yard-fill"), "garden");
put("Nature", i("toys-fill"), "playground");
put("Nature", i("pets-fill"), "dog_park");
put("Nature", i("outdoor_grill-fill"), "picnic_site");
put("Nature", i("golf_course-fill"), "golf");
put("Nature", i("stadium-fill"), "stadium");
put("Nature", i("pool-fill"), "swimming");
put("Nature", i("sports_soccer-fill"), "pitch", "soccer");
put("Nature", i("sports_tennis-fill"), "tennis");
put("Nature", i("sports_basketball-fill"), "basketball");
put("Nature", i("sports_baseball-fill"), "baseball");
put("Nature", i("sports_football-fill"), "american_football");
put("Nature", i("sports_cricket-fill"), "cricket");
put("Nature", i("downhill_skiing-fill"), "skiing");
put("Health", i("local_hospital-fill"), "hospital");
put("Health", i("local_pharmacy-fill"), "pharmacy");
put("Health", i("medical_services-fill"), "doctors", "dentist");
put("Health", i("pets-fill"), "veterinary");
put("Transport", i("directions_bus-fill"), "bus");
put("Transport", i("train-fill"), "railway");
put("Transport", i("subway-fill"), "railway_metro");
put("Transport", i("tram-fill"), "railway_light");
put("Transport", i("directions_boat-fill"), "ferry");
put("Transport", i("anchor-fill"), "harbor");
put("Transport", i("flight-fill"), "airport", "airfield", "airport_11");
put("Transport", i("directions_car-fill"), "car");
put("Transport", i("local_gas_station-fill"), "fuel");
put("Transport", i("local_parking-fill"), "parking", "parking_garage");
put("Transport", i("directions_bike-fill"), "bicycle", "bicycle_rental");
put("Transport", i("door_front-fill"), "entrance");
put("Services", i("account_balance-fill"), "bank", "town_hall");
put("Services", i("local_atm-fill"), "atm");
put("Services", i("local_post_office-fill"), "post");
put("Services", i("local_library-fill"), "library");
put("Services", i("school-fill"), "school", "college");
put("Services", i("local_police-fill"), "police");
put("Services", i("local_fire_department-fill"), "fire_station");
put("Services", i("church-fill"), "place_of_worship", "religious_christian");
put("Services", i("mosque-fill"), "religious_muslim");
put("Services", i("synagogue-fill"), "religious_jewish");
put("Services", i("info-fill"), "information");
put("Services", i("wc-fill"), "toilets");
put("Services", i("water_drop-fill"), "drinking_water");
put("Services", i("flag-fill"), "embassy");
put("Services", i("call-fill"), "telephone");
put("Services", i("business_center-fill"), "office");
put("Services", i("factory-fill"), "industry");
put("Services", i("warehouse-fill"), "warehouse");

/** OpenStreetMap kinds of places, as search results have them, by the map's own name. */
const ALIASES: Record<string, string> = {
  supermarket: "grocery", convenience: "grocery", greengrocer: "grocery", deli: "grocery",
  pub: "bar", nightclub: "bar", biergarten: "beer", food_court: "fast_food",
  hotel: "lodging", hostel: "lodging", guest_house: "lodging", motel: "lodging", apartment: "lodging",
  camp_site: "campsite", caravan_site: "campsite",
  bicycle_parking: "bicycle", station: "railway", halt: "railway", bus_stop: "bus", bus_station: "bus",
  tram_stop: "railway_light", subway_entrance: "railway_metro", subway: "railway_metro",
  ferry_terminal: "ferry", aerodrome: "airport", charging_station: "fuel", car_rental: "car",
  viewpoint: "attraction", artwork: "art_gallery", memorial: "monument", gallery: "art_gallery",
  nature_reserve: "park", sports_centre: "stadium", fitness_centre: "stadium",
  clinic: "doctors", kindergarten: "school", university: "college", townhall: "town_hall",
  post_office: "post", marketplace: "shop", mall: "shop", department_store: "shop",
  clothes: "clothing_store", shoes: "clothing_store", wine: "alcohol_shop", beverages: "alcohol_shop",
  cosmetics: "shop", books: "library", dry_cleaning: "laundry",
};

/** A place's badge: its name among the map's images, its color, and its icon. */
export interface Badge {
  image: string;
  color: string;
  icon: string;
}

const PREFIX = "mm-";

/** The selected place's pin, in px: its head across, and how high its middle stands. */
export const PIN_HEAD = 34;
export const PIN_HEIGHT = 31;
/** The stem, from the spot up to under the head. */
export const PIN_STEM = 16;

const ratio = () => Math.max(window.devicePixelRatio || 1, 1);

function canvas(width: number, height: number) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return [c, c.getContext("2d")!] as const;
}

/** A round badge of [color] with [icon] on it in white, [size] px across. */
export function badgeImage(icon: string, color: string, size = 24, border = 0): ImageData {
  const d = ratio();
  const px = Math.round(size * d);
  const [, ctx] = canvas(px, px);
  const r = px / 2;
  if (border) {
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(r, r, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(r, r, r - border * d, 0, Math.PI * 2);
  ctx.fill();
  // The icon, 15 of its 24, in the middle.
  const iconSize = (px * 15) / 24;
  ctx.fillStyle = "#ffffff";
  drawIcon(ctx, icon, r - iconSize / 2, r - iconSize / 2, iconSize);
  return ctx.getImageData(0, 0, px, px);
}

/**
 * The map's place icons drawn again in the app's own style: a white Material icon on a round
 * badge, colored by kind of place, as on other maps. They go by the names of the icons in the
 * map style's own set (OpenMapTiles place classes) with a prefix, and the place layers ask for
 * those first; kinds without a good match keep the style's icon.
 */
export const PoiIcons = {
  /** The badge for [place], by its kind, or null when there's no good one. */
  forPlace(p: Place): Badge | null {
    const candidates = [
      p.type,
      p.type ? ALIASES[p.type] : null,
      p.poiClass,
      p.key === "public_transport" ? (p.type === "station" ? "railway" : "bus") : p.key === "shop" ? "shop" : p.key === "tourism" ? "attraction" : p.key === "leisure" ? "park" : null,
    ];
    const name = candidates.find((c) => c && ICONS.has(c));
    if (!name) return null;
    const [kind, icon] = ICONS.get(name)!;
    return { image: PREFIX + name, color: pastel(KIND_COLORS[kind]), icon };
  },

  /** Puts the icons in the map's style and has its place layers use them. */
  apply(map: MapLibre) {
    for (const [name, [kind, icon]] of ICONS) {
      if (!map.hasImage(PREFIX + name)) map.addImage(PREFIX + name, badgeImage(icon, pastel(KIND_COLORS[kind])), { pixelRatio: ratio() });
    }
    for (const layer of map.getStyle().layers) {
      if (layer.type !== "symbol") continue;
      const sourceLayer = (layer as any)["source-layer"];
      let name: any;
      if (sourceLayer === "aerodrome_label") name = "airport_11";
      else if (sourceLayer !== "poi" || layer.layout?.["icon-image"] == null) continue;
      else if (layer.id === "poi_transit") name = ["to-string", ["get", "class"]];
      // The style's own icon names: the place's kind, or for a few shops what they sell.
      else name = ["case", ["any", ["==", ["get", "subclass"], "florist"], ["==", ["get", "subclass"], "furniture"]], ["to-string", ["get", "subclass"]], ["to-string", ["get", "class"]]];
      // The style draws stops small; a badge needs a little more to read.
      if (layer.id === "poi_transit") map.setLayoutProperty(layer.id, "icon-size", 0.85);
      // Ours where there is one, else the style's.
      map.setLayoutProperty(layer.id, "icon-image", ["coalesce", ["image", ["concat", PREFIX, name]], ["image", name]]);
    }
  },

  /** The place layers' own filters, so a hidden place can be shown again. */
  filters: new WeakMap<object, Map<string, any>>(),

  /**
   * Hides the map's own icon and name for [place] (null: none), where the pin for it stands
   * instead. The map's places have no ids to go by, so it's the one by that name right there:
   * others by the same name, like the rest of a chain, stay.
   */
  hide(map: MapLibre, p: Place | null) {
    const style = map.style;
    const layers = map.getStyle().layers.filter((l: any) => l.type === "symbol" && l["source-layer"] === "poi");
    let original = this.filters.get(style);
    if (!original) {
      original = new Map(layers.map((l: any) => [l.id, l.filter ?? null]));
      this.filters.set(style, original);
    }
    for (const layer of layers) {
      const own = original.get(layer.id) ?? null;
      let hidden: any = null;
      if (p) {
        const e = 0.0003;
        const box = {
          type: "Polygon",
          coordinates: [[[p.lon - e, p.lat - e], [p.lon + e, p.lat - e], [p.lon + e, p.lat + e], [p.lon - e, p.lat + e], [p.lon - e, p.lat - e]]],
        };
        hidden = ["!", ["all", ["==", ["get", "name"], p.name], ["within", box]]];
      }
      const filter = hidden == null ? own : own == null ? hidden : ["all", own, hidden];
      map.setFilter(layer.id, filter);
    }
  },
};
