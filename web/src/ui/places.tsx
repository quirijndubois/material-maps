import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { dayName, OpeningHours, type PlaceDetails, type WikiSummary } from "../details";
import { formatCoordinates, formatDistance, isAbort, metersBetween, type LatLng } from "../geo";
import { Icon, i } from "../icons";
import { categoryById, kindIcon, type Category, type PlaceKind } from "../placeKinds";
import { FAVOURITES, isSameAs, placeCount, type Place, type PlaceList, type Shortcut } from "../places";
import { Geocoder, ResultRanking } from "../search";
import { quickButton } from "../settings";
import { PoiIcons } from "../map/poiIcons";
import { Button, Checkbox, Chip, FilterChip, IconButton, ListItem, ModalSheet, NameDialog, Progress, Spinner, useBack } from "./common";
import { EdgeSheet } from "./sheet";

const distanceText = (from: LatLng | null, p: Place) => (from ? formatDistance(metersBetween(from, p)) : null);

export function PlaceRow({ place, from, onClick, recent, action }: { place: Place; from: LatLng | null; onClick: () => void; recent?: boolean; action?: ComponentChildren }) {
  const distance = distanceText(from, place);
  return (
    <ListItem
      headline={<span class="ellipsis" style={{ display: "block" }}>{place.name}</span>}
      supporting={place.subtitle ? <span class="ellipsis" style={{ display: "block" }}>{place.subtitle}</span> : undefined}
      lead={<Icon path={recent ? i("history") : placeIcon(place)} />}
      trail={distance == null && !action ? undefined : <>{distance && <span class="label-medium">{distance}</span>}{action}</>}
      onClick={onClick}
    />
  );
}

function placeIcon(p: Place): string {
  switch (p.key) {
    case "amenity":
      switch (p.type) {
        case "restaurant": case "fast_food": case "food_court": return i("restaurant");
        case "cafe": return i("local_cafe");
        case "bar": case "pub": case "biergarten": return i("local_bar");
        case "fuel": case "charging_station": return i("local_gas_station");
        case "parking": case "bicycle_parking": return i("local_parking");
        case "hospital": case "clinic": case "doctors": return i("local_hospital");
        case "pharmacy": return i("local_pharmacy");
        case "school": case "university": case "college": case "kindergarten": return i("school");
        case "bank": case "atm": return i("account_balance");
        default: return i("location_on");
      }
    case "shop": return ["supermarket", "convenience", "greengrocer"].includes(p.type ?? "") ? i("grocery") : i("storefront");
    case "railway":
    case "public_transport": return i("train");
    case "highway": return p.type === "bus_stop" ? i("directions_bus") : i("signpost");
    case "tourism": return ["hotel", "hostel", "motel", "guest_house"].includes(p.type ?? "") ? i("hotel") : i("museum");
    case "leisure": return i("park");
    case "place":
    case "boundary": return i("location_city");
    case "building": return i("home");
    default: return categoryIcon(p.type ?? null);
  }
}

/** For results that only carry a category, such as Transitous's "supermarket" or "museum". */
function categoryIcon(category: string | null): string {
  switch (category) {
    case "restaurant": case "fast_food": case "food_court": return i("restaurant");
    case "cafe": return i("local_cafe");
    case "bar": case "pub": case "biergarten": return i("local_bar");
    case "fuel": case "charging_station": return i("local_gas_station");
    case "parking": case "bicycle_parking": return i("local_parking");
    case "hospital": case "clinic": case "doctors": return i("local_hospital");
    case "pharmacy": case "chemist": return i("local_pharmacy");
    case "school": case "university": case "college": case "kindergarten": return i("school");
    case "bank": case "atm": return i("account_balance");
    case "supermarket": case "convenience": case "greengrocer": return i("grocery");
    case "hotel": case "hostel": case "motel": case "guest_house": return i("hotel");
    case "museum": case "attraction": case "artwork": case "gallery": return i("museum");
    case "park": case "garden": case "playground": return i("park");
    case "place": case "state": case "city": case "town": case "village": case "suburb": return i("location_city");
    case "station": case "railway": return i("train");
    case "bus_stop": case "bus_station": return i("directions_bus");
    case null: return i("location_on");
    default: return category.startsWith("shop") ? i("storefront") : i("location_on");
  }
}

/** A search suggestion for every place of a kind nearby, above the places found by name. */
export function KindRow({ kind, loading, onClick }: { kind: PlaceKind; loading: boolean; onClick: () => void }) {
  return (
    <ListItem
      headline={kind.label}
      supporting="Show all nearby"
      lead={
        <span class="circle-badge" style={{ background: "var(--md-primary-container)", color: "var(--md-on-primary-container)" }}>
          {loading ? <Spinner size="medium" /> : <Icon path={kindIcon(kind)} size={22} />}
        </span>
      }
      onClick={onClick}
    />
  );
}

export function SearchHint({ text }: { text: string }) {
  return <div class="body-medium variant" style={{ padding: "16px 24px" }}>{text}</div>;
}

export function RecentsSection({ recents, here, onPick, onClear }: { recents: Place[]; here: LatLng | null; onPick: (p: Place) => void; onClear: () => void }) {
  return (
    <>
      <div class="row" style={{ padding: "0 4px 0 16px" }}>
        <span class="title-small variant grow">Recent</span>
        <Button kind="text" onClick={onClear}>Clear</Button>
      </div>
      {recents.map((p) => <PlaceRow place={p} from={here} onClick={() => onPick(p)} recent />)}
    </>
  );
}

export const listIcon = (l: PlaceList) => (l.id === FAVOURITES ? i("star-fill") : i("list"));

/** The saved lists, shown in the search panel before anything is typed. */
export function SavedListsSection({ lists, onOpen }: { lists: PlaceList[]; onOpen: (l: PlaceList) => void }) {
  return (
    <>
      <div class="title-small variant" style={{ padding: "8px 16px 4px" }}>Saved</div>
      {lists.map((l) => (
        <ListItem headline={<span class="ellipsis" style={{ display: "block" }}>{l.name}</span>} supporting={placeCount(l.places.length)} lead={<Icon path={listIcon(l)} style={{ color: "var(--md-tertiary)" }} />} onClick={() => onOpen(l)} />
      ))}
    </>
  );
}

/** Pick the lists a place is on, or start a new one with it. */
export function SaveToListSheet({ place, lists, onToggle, onCreate, onDismiss }: {
  place: Place;
  lists: PlaceList[];
  onToggle: (l: PlaceList) => void;
  onCreate: (name: string) => void;
  onDismiss: () => void;
}) {
  const [naming, setNaming] = useState(false);
  return (
    <ModalSheet onDismiss={onDismiss}>
      <div class="title-large ellipsis" style={{ padding: "8px 24px" }}>Save “{place.name}”</div>
      {lists.map((l) => (
        <ListItem headline={l.name} supporting={placeCount(l.places.length)} lead={<Icon path={listIcon(l)} />} trail={<Checkbox on={l.places.some((p) => isSameAs(p, place))} />} onClick={() => onToggle(l)} />
      ))}
      <ListItem headline="New list" lead={<Icon path={i("add")} />} onClick={() => setNaming(true)} />
      <div style={{ height: "16px" }} />
      {naming && <NameDialog title="New list" initial="" onConfirm={(name) => { setNaming(false); onCreate(name); }} onDismiss={() => setNaming(false)} />}
    </ModalSheet>
  );
}

/** An open list: its places, to pick one or take it off the list. */
export function PlaceListPanel({ list, here, onSelect, onRemove, onRename, onDelete, onClose }: {
  list: PlaceList;
  here: LatLng | null;
  onSelect: (p: Place) => void;
  onRemove: (p: Place) => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  return (
    <div class="card panel" style={{ padding: "8px 0" }}>
      <div class="row" style={{ padding: "0 4px", position: "relative" }}>
        <IconButton icon={i("arrow_back")} label="Back" onClick={onClose} />
        <div class="col grow">
          <span class="title-large ellipsis">{list.name}</span>
          <span class="body-small variant">{placeCount(list.places.length)}</span>
        </div>
        {list.id !== FAVOURITES && (
          <>
            <IconButton icon={i("more_vert")} label="More" onClick={() => setMenu(!menu)} />
            {menu && (
              <>
                <div style={{ position: "fixed", inset: 0, zIndex: 4 }} onClick={() => setMenu(false)} />
                <div class="menu" role="menu">
                  <button type="button" class="state" onClick={() => { setMenu(false); setRenaming(true); }}>Rename</button>
                  <button type="button" class="state" onClick={() => { setMenu(false); onDelete(); }}>Delete list</button>
                </div>
              </>
            )}
          </>
        )}
      </div>
      {list.places.length === 0 ? (
        <div class="body-medium variant" style={{ padding: "12px 20px" }}>Nothing here yet. Open a place and tap Save to add it.</div>
      ) : (
        <div class="vscroll" style={{ maxHeight: "min(360px, var(--list-max, 360px))" }}>
          {list.places.map((p) => (
            <PlaceRow place={p} from={here} onClick={() => onSelect(p)} action={<IconButton icon={i("close")} label="Remove from list" onClick={(e) => { e.stopPropagation(); onRemove(p); }} />} />
          ))}
        </div>
      )}
      {renaming && <NameDialog title="Rename list" initial={list.name} onConfirm={(name) => { setRenaming(false); onRename(name); }} onDismiss={() => setRenaming(false)} />}
    </div>
  );
}

const QUICK_ICONS: Record<Shortcut, string> = { Home: i("home"), Work: i("work") };

/** Home, Work and kinds of places, as chips under the search bar. */
export function QuickChips({ buttons, shortcuts, loading, onShortcut, onCategory }: {
  buttons: string[];
  shortcuts: Partial<Record<Shortcut, Place>>;
  loading: Category | null;
  onShortcut: (s: Shortcut) => void;
  onCategory: (c: Category) => void;
}) {
  return (
    <div class="chips-bar">
      {buttons.map((id) => {
        const button = quickButton(id);
        if (!button) return null;
        if (id === "Home" || id === "Work") {
          const s = id as Shortcut;
          return <Chip elevated icon={QUICK_ICONS[s]} onClick={() => onShortcut(s)}>{shortcuts[s] ? button.label : `Set ${button.label.toLowerCase()}`}</Chip>;
        }
        const c = categoryById(id)!;
        return <Chip elevated icon={c.icon} loading={loading?.id === c.id} onClick={() => onCategory(c)}>{c.label}</Chip>;
      })}
    </div>
  );
}

/** The sheet's lowest resting height, above the bottom edge: its handle, header and sort buttons. */
const PEEK_HEIGHT = 132;

/**
 * Everything a search put on the map, as a sheet that comes up from the bottom on phones, or a
 * card in the side column. Recommended first (near and well known), or simply nearest first.
 */
export function ResultsPanel({ title, places, here, from, onSelect, onClose, maxHeight, wide }: {
  title: string;
  places: Place[];
  here: LatLng | null;
  from: LatLng | null;
  onSelect: (p: Place) => void;
  onClose: () => void;
  maxHeight: number;
  wide: boolean;
}) {
  const [nearestFirst, setNearestFirst] = useState(false);
  const sorted = nearestFirst ? ResultRanking.nearest(places, from) : ResultRanking.recommended(places, from);
  const header = (
    <>
      <div class="row" style={{ padding: "0 8px 0 24px" }}>
        <div class="col grow">
          <span class="title-large ellipsis">{title}</span>
          <span class="body-small variant">{placeCount(places.length)}</span>
        </div>
        <IconButton icon={i("close")} label="Close" onClick={onClose} />
      </div>
      <div class="row gap-8" style={{ padding: "4px 20px 8px" }}>
        <FilterChip selected={!nearestFirst} icon={i("star-fill")} onClick={() => setNearestFirst(false)}>Recommended</FilterChip>
        <FilterChip selected={nearestFirst} icon={i("near_me-fill")} onClick={() => setNearestFirst(true)}>Nearest</FilterChip>
      </div>
    </>
  );
  const rows = sorted.map((p) => <PlaceRow place={p} from={here} onClick={() => onSelect(p)} />);
  if (wide) {
    return (
      <div class="card panel col" style={{ paddingTop: "8px", maxHeight: `${maxHeight}px` }}>
        {header}
        <div class="vscroll">{rows}</div>
      </div>
    );
  }
  return (
    <EdgeSheet low={PEEK_HEIGHT} middle={maxHeight * 0.55} high={maxHeight} glideKey={places} header={header}>
      {rows}
    </EdgeSheet>
  );
}

/** Whether the place is open now, and how to reach it. */
function PlaceDetailsRows({ details }: { details: PlaceDetails }) {
  const [showWeek, setShowWeek] = useState(false);
  const hours = details.openingHours;
  const state = hours ? OpeningHours.state(hours) : null;
  const week = hours ? OpeningHours.week(hours) : null;
  const today = (new Date().getDay() + 6) % 7;
  const url = details.website ? (details.website.startsWith("http") ? details.website : `https://${details.website}`) : null;
  let host = details.website;
  try {
    if (url) host = new URL(url).host.replace(/^www\./, "");
  } catch {
    // The text as it is.
  }
  return (
    <div class="col" style={{ paddingTop: "8px" }}>
      {hours && (
        <>
          <button type="button" class={`row gap-4 ${week ? "state" : ""}`} style={{ border: "none", background: "none", padding: "4px 0", textAlign: "left", cursor: week ? "pointer" : "default" }} onClick={() => week && setShowWeek(!showWeek)}>
            <span class="body-medium" style={{ color: state?.open === true ? "var(--md-tertiary)" : state?.open === false ? "var(--md-error)" : "var(--md-on-surface-variant)" }}>
              {state?.text ?? hours}
            </span>
            {week && <Icon path={showWeek ? i("keyboard_arrow_up") : i("keyboard_arrow_down")} size={20} label={showWeek ? "Hide opening hours" : "Show opening hours"} style={{ color: "var(--md-on-surface-variant)" }} />}
          </button>
          {showWeek && week && (
            <div class="col" style={{ paddingBottom: "4px" }}>
              {week.map((times, k) => (
                <div class={`row body-medium ${k === today ? "bold" : ""}`} style={{ padding: "1px 0" }}>
                  <span style={{ width: "110px" }}>{dayName(k)}</span>
                  <span>{times}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {details.phone && (
        <a class="row gap-8 body-medium" style={{ padding: "4px 0", textDecoration: "none" }} href={`tel:${details.phone.replace(/[^\d+]/g, "")}`}>
          <Icon path={i("call")} size={18} />
          {details.phone}
        </a>
      )}
      {url && (
        <a class="row gap-8 body-medium" style={{ padding: "4px 0", textDecoration: "none" }} href={url} target="_blank" rel="noopener">
          <Icon path={i("language")} size={18} />
          <span class="ellipsis">{host}</span>
        </a>
      )}
    </div>
  );
}

/** A Wikipedia summary with the article's picture, credited and linked as the license asks. */
function WikiCard({ summary }: { summary: WikiSummary }) {
  const [expanded, setExpanded] = useState(false);
  useEffect(() => setExpanded(false), [summary]);
  return (
    <div class="col" style={{ paddingTop: "12px", paddingRight: "12px" }}>
      {summary.imageUrl && <img class="wiki-image" src={summary.imageUrl} alt={summary.title} loading="lazy" />}
      <span class={`body-medium ${expanded ? "" : "clamp-4"}`} style={{ paddingTop: "8px", cursor: "pointer" }} onClick={() => setExpanded(!expanded)}>
        {summary.extract}
      </span>
      <a class="label-medium" style={{ padding: "6px 0", textDecoration: "none" }} href={summary.url} target="_blank" rel="noopener">From Wikipedia</a>
    </div>
  );
}

export function PlaceCard({ place, details, wiki, loading, saved, onSave, onShare, onMeasure, onDirections, onOpenElsewhere, onClose, sheet, maxHeight, departures }: {
  place: Place;
  details: PlaceDetails | null;
  wiki: WikiSummary | null;
  loading: boolean;
  saved: boolean;
  onSave: () => void;
  onShare: () => void;
  onMeasure: () => void;
  onDirections: () => void;
  onOpenElsewhere: () => void;
  onClose: () => void;
  /** Against the bottom edge of the screen, rather than a card floating over the map. */
  sheet: boolean;
  /** The most it may cover, from the bottom of the screen. */
  maxHeight: number;
  departures: ComponentChildren | null;
}) {
  const badge = PoiIcons.forPlace(place);
  const header = useRef<HTMLDivElement>(null);
  const [headerHeight, setHeaderHeight] = useState(96);
  useEffect(() => {
    const el = header.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setHeaderHeight(el.offsetHeight + 22));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const head = (
    <div class="row-top" ref={header} style={{ padding: "0 8px 8px 20px" }}>
      {/* The kind of place, as on the map. */}
      {badge && (
        <span class="circle-badge" style={{ width: "44px", height: "44px", background: badge.color, color: "#fff", marginTop: "12px", marginRight: "14px" }}>
          <Icon path={badge.icon} size={26} />
        </span>
      )}
      <div class="col grow" style={{ paddingTop: "12px" }}>
        <span class="title-large clamp-2">{place.name}</span>
        {place.subtitle && <span class="body-medium variant">{place.subtitle}</span>}
        {/* Stops already say what runs there ("Bus · Tram"); "Station"/"Stop" adds nothing. */}
        {place.type && place.key !== "public_transport" && (
          <span class="label-large primary-text" style={{ paddingTop: "4px" }}>
            {place.type.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}
          </span>
        )}
      </div>
      <IconButton icon={i("close")} label="Close" onClick={onClose} />
    </div>
  );
  const body = (
    <div style={{ padding: "0 8px 20px 20px" }}>
      {/* Say it's coming rather than have hours and a photo pop in out of nowhere. */}
      {loading && (
        <div class="row gap-8" style={{ paddingTop: "12px" }}>
          <Spinner size="small" />
          <span class="body-small variant">Loading details…</span>
        </div>
      )}
      {details && <PlaceDetailsRows details={details} />}
      {wiki && <WikiCard summary={wiki} />}
      <div class="hscroll" style={{ paddingTop: "16px" }}>
        <Button icon={i("directions-fill")} onClick={onDirections}>Directions</Button>
        <Button kind="outlined" icon={saved ? i("bookmark-fill") : i("bookmark")} onClick={onSave}>{saved ? "Saved" : "Save"}</Button>
        <Button kind="outlined" icon={i("share-fill")} onClick={onShare}>Share</Button>
        <Button kind="outlined" icon={i("straighten-fill")} onClick={onMeasure}>Measure</Button>
        <IconButton icon={i("open_in_new")} label="Open in another app" size="outlined" onClick={onOpenElsewhere} />
      </div>
      {departures}
    </div>
  );
  if (!sheet) {
    return (
      <div class="card panel col" style={{ maxHeight: `${maxHeight}px`, paddingTop: "8px" }}>
        {head}
        <div class="vscroll">{body}</div>
      </div>
    );
  }
  // Heights it rests at: just its name, about half the screen, and all of it, as far as it goes.
  return (
    <EdgeSheet low={Math.min(headerHeight, maxHeight)} middle={maxHeight * 0.55} high={maxHeight} glideKey={place} onDismiss={onClose} header={head}>
      {body}
    </EdgeSheet>
  );
}

export function PickOnMapPanel({ title, place, aim, onDone, onClose }: { title: string; place: Place | null; aim: LatLng | null; onDone: () => void; onClose: () => void }) {
  return (
    <div class="card panel" style={{ padding: "8px 8px 16px 20px" }}>
      <div class="row">
        <div class="col grow" style={{ paddingTop: "8px" }}>
          <span class="label-large variant">{title}</span>
          <span class="title-large ellipsis">{place?.name ?? (aim ? formatCoordinates(aim.lat, aim.lon) : "")}</span>
          <span class="body-small variant ellipsis">{place?.subtitle || "Move the map to aim the crosshair, or tap the map."}</span>
        </div>
        <IconButton icon={i("close")} label="Cancel" onClick={onClose} />
      </div>
      <div style={{ paddingTop: "12px" }}>
        <Button icon={i("check")} onClick={onDone} disabled={!aim}>Choose this place</Button>
      </div>
    </div>
  );
}

/** The measured distance so far, including the stretch to the crosshair. */
export function MeasurePanel({ points, aim, onAdd, onUndo, onClose }: { points: LatLng[]; aim: LatLng | null; onAdd: () => void; onUndo: () => void; onClose: () => void }) {
  const path = aim ? [...points, aim] : points;
  let total = 0;
  for (let k = 1; k < path.length; k++) total += metersBetween(path[k - 1], path[k]);
  return (
    <div class="card panel" style={{ padding: "8px 8px 16px 20px" }}>
      <div class="row">
        <div class="col grow" style={{ paddingTop: "8px" }}>
          <span class="label-large variant">Total distance</span>
          <span class="headline-medium primary-text">{formatDistance(total)}</span>
        </div>
        <IconButton icon={i("close")} label="Stop measuring" onClick={onClose} />
      </div>
      <span class="body-small variant">Move the map to aim the crosshair, or tap the map.</span>
      <div class="row gap-8" style={{ paddingTop: "12px" }}>
        <Button icon={i("add")} onClick={onAdd}>Add point</Button>
        <Button kind="outlined" icon={i("undo")} onClick={onUndo} disabled={points.length <= 1}>Undo</Button>
      </div>
    </div>
  );
}

/**
 * A full-screen search for picking one place, such as a stop on the way or Home. Before anything
 * is typed it offers saved and recent places, and choosing on the map.
 */
export function PlacePicker({ title, near, suggestions, onPick, onDismiss, onPickMyLocation, onChooseOnMap }: {
  title: string;
  near: LatLng | null;
  suggestions: Place[];
  onPick: (p: Place) => void;
  onDismiss: () => void;
  /** When set, "Your location" is offered first. */
  onPickMyLocation: (() => void) | null;
  /** When set, "Choose on map" is offered too. */
  onChooseOnMap: (() => void) | null;
}) {
  useBack(true, onDismiss);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        setResults(await Geocoder.search(q, near, null, setResults, abort.signal));
      } catch (e) {
        if (!isAbort(e)) setResults([]);
      } finally {
        if (!abort.signal.aborted) setSearching(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query]);
  const shown = query.trim() ? results : suggestions;
  return (
    <div class="fullscreen" role="dialog" aria-label={title} style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <label class="field" style={{ margin: "12px" }}>
        <IconButton icon={i("arrow_back")} label="Back" onClick={onDismiss} />
        <input ref={input} value={query} placeholder={title} aria-label={title} onInput={(e) => setQuery(e.currentTarget.value)} />
        {query && <IconButton icon={i("close")} label="Clear" onClick={() => setQuery("")} />}
      </label>
      {searching ? <Progress /> : <div class="progress-space" />}
      <div class="vscroll grow">
        {onPickMyLocation && !query.trim() && <ListItem headline="Your location" lead={<Icon path={i("my_location-fill")} style={{ color: "var(--md-primary)" }} />} onClick={onPickMyLocation} />}
        {onChooseOnMap && !query.trim() && <ListItem headline="Choose on map" lead={<Icon path={i("pin_drop-fill")} style={{ color: "var(--md-primary)" }} />} onClick={onChooseOnMap} />}
        {shown.map((p) => <PlaceRow place={p} from={near} onClick={() => onPick(p)} />)}
      </div>
    </div>
  );
}

