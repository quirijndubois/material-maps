import { useEffect, useRef, useState } from "preact/hooks";
import { commonStops, type AlongHit } from "../alongRoute";
import { clock, distanceUnits, formatDistance, formatDuration } from "../geo";
import { Icon, i } from "../icons";
import type { Place } from "../places";
import { kindIcon, PlaceKinds, type PlaceKind } from "../placeKinds";
import { laneShown, legColor, MODE_LABEL, TRAVEL_MODES, type Lane, type Maneuver, type Route, type RouteProgress, type TravelMode } from "../routing";
import { transitModeIcon } from "../transit";
import { Button, FilterChip, IconButton, ListItem, Progress, Segmented, Spinner, useNow } from "./common";


/** A north arrow that turns with the map; tapping it points the map north again. */
export function Compass({ bearing, onClick }: { bearing: number; onClick: () => void }) {
  return (
    <button type="button" class="fab small state" onClick={onClick} aria-label="Point north" title="Point north">
      <svg width="22" height="22" viewBox="0 0 22 22" style={{ transform: `rotate(${-bearing}deg)` }}>
        <path d="M11 0 L16.3 11 L5.7 11 Z" fill="var(--md-error)" />
        <path d="M11 22 L16.3 11 L5.7 11 Z" fill="var(--md-on-surface-variant)" />
      </svg>
    </button>
  );
}

export const TRAVEL_MODE_ICONS: Record<TravelMode, string> = {
  Car: i("directions_car-fill"),
  Bike: i("directions_bike-fill"),
  Walk: i("directions_walk-fill"),
  Transit: i("directions_railway-fill"),
};

/** An arrow for a direction like `left`, `slight right` or `uturn`, as used by turns and lanes. */
function directionIcon(direction: string): string {
  switch (direction) {
    case "uturn": return i("u_turn_left-fill");
    case "sharp right": return i("turn_sharp_right-fill");
    case "right": return i("turn_right-fill");
    case "slight right": return i("turn_slight_right-fill");
    case "slight left": return i("turn_slight_left-fill");
    case "left": return i("turn_left-fill");
    case "sharp left": return i("turn_sharp_left-fill");
    default: return i("straight-fill");
  }
}

/** OSRM maneuver types and modifiers: https://project-osrm.org/docs/v5.24.0/api/#stepmaneuver-object */
export function maneuverIcon(m: Maneuver | null): string {
  if (!m) return i("straight-fill");
  const left = m.modifier?.includes("left") ?? false;
  switch (m.type) {
    case "depart": return i("trip_origin-fill");
    case "arrive": return i("flag-fill");
    // Public transport: the line's own kind of vehicle.
    case "board":
    case "alight": return transitModeIcon(m.modifier ?? "");
    case "stairs": return i("stairs-fill");
    case "elevator": return i("elevator-fill");
    case "merge": return i("merge-fill");
    case "roundabout":
    case "rotary":
    case "roundabout turn":
    case "exit roundabout":
    case "exit rotary": return left && m.type === "roundabout turn" ? i("roundabout_left-fill") : i("roundabout_right-fill");
    case "on ramp":
    case "off ramp": return left ? i("ramp_left-fill") : i("ramp_right-fill");
    case "fork": return left ? i("fork_left-fill") : i("fork_right-fill");
    default: return directionIcon(m.modifier ?? "straight");
  }
}

/** The lanes at the next junction, with the ones to be in lit up. */
function LaneRow({ lanes }: { lanes: Lane[] }) {
  return (
    <div class="row gap-2" style={{ paddingTop: "8px" }}>
      {lanes.map((lane) => <Icon path={directionIcon(laneShown(lane))} size={28} style={{ opacity: lane.valid ? 1 : 0.35 }} />)}
    </div>
  );
}

/** A round speed limit sign, in km/h or mph as the settings say. */
export function SpeedLimitSign({ kmh }: { kmh: number }) {
  const value = distanceUnits === "Imperial" ? Math.round(kmh / 1.609344 / 5) * 5 : kmh;
  return <div class="speed-limit" aria-label={`Speed limit ${value}`}>{value}</div>;
}

/** How fast the user is going, in the units they picked; red when they're clearly over [limitKmh]. */
export function Speedometer({ metersPerSecond, limitKmh }: { metersPerSecond: number; limitKmh: number | null }) {
  const kmh = metersPerSecond * 3.6;
  const imperial = distanceUnits === "Imperial";
  const value = Math.round(imperial ? kmh / 1.609344 : kmh);
  const over = limitKmh != null && kmh > limitKmh + 3;
  return (
    <div class={`speedometer ${over ? "over" : ""}`} aria-label={`Speed ${value} ${imperial ? "miles" : "kilometers"} per hour`}>
      <span class="title-large bold">{value}</span>
      <span class="label-small">{imperial ? "mph" : "km/h"}</span>
    </div>
  );
}

const eta = (seconds: number) => clock(Date.now() + seconds * 1000);

export function DirectionsHeader({ origin, destination, onChangeOrigin, onChangeDestination, onSwap, mode, onModeChange, onBack, stops, onAddStop, onRemoveStop, accent }: {
  /** Where the route starts; null for the user's location. */
  origin: Place | null;
  destination: Place;
  onChangeOrigin: () => void;
  onChangeDestination: () => void;
  onSwap: () => void;
  mode: TravelMode;
  onModeChange: (m: TravelMode) => void;
  onBack: () => void;
  stops: Place[];
  onAddStop: () => void;
  onRemoveStop: (p: Place) => void;
  accent: string;
}) {
  // Public transport plans from A to B only.
  const withStops = mode !== "Transit";
  return (
    <div class="surface-high" style={{ borderRadius: "28px", boxShadow: "var(--elevation-2)", padding: "4px 16px 12px 4px" }}>
      <div class="row">
        <IconButton icon={i("arrow_back")} label="Back" onClick={onBack} />
        <div class="col grow gap-2">
          {/* Tapping either end picks another place; the arrows swap them. */}
          <div class="row">
            <Icon path={i("trip_origin-fill")} size={16} style={{ color: "var(--md-primary)" }} />
            <button type="button" class="body-medium ellipsis grow state" style={{ textAlign: "left", border: "none", background: "none", padding: "4px 0 4px 8px", color: origin ? undefined : "var(--md-on-surface-variant)" }} onClick={onChangeOrigin} aria-label="Change starting point">
              {origin?.name ?? "Your location"}
            </button>
            <IconButton icon={i("swap_vert")} label="Swap start and destination" size="small" iconSize={20} onClick={onSwap} />
          </div>
          {withStops && stops.map((stop, k) => (
            <div class="row">
              {/* In the color of the stretch of route that leads to it. */}
              <Icon path={i("trip_origin-fill")} size={16} style={{ color: legColor(k, accent) }} />
              <span class="body-medium ellipsis grow" style={{ paddingLeft: "8px" }}>{stop.name}</span>
              <IconButton icon={i("close")} label="Remove stop" size="tiny" iconSize={16} onClick={() => onRemoveStop(stop)} />
            </div>
          ))}
          <div class="row">
            <Icon path={i("location_on-fill")} size={16} style={{ color: "var(--md-error)" }} />
            <button type="button" class="title-medium ellipsis grow state" style={{ textAlign: "left", border: "none", background: "none", padding: "4px 0 4px 8px" }} onClick={onChangeDestination} aria-label="Change destination">
              {destination.name}
            </button>
            {withStops && <IconButton icon={i("add_location_alt")} label="Add stop" size="small" iconSize={20} onClick={onAddStop} />}
          </div>
        </div>
      </div>
      <div style={{ paddingLeft: "12px", paddingTop: "8px" }}>
        <Segmented options={TRAVEL_MODES.map((m) => ({ value: m, label: MODE_LABEL[m], icon: TRAVEL_MODE_ICONS[m] }))} selected={mode} onSelect={onModeChange} />
      </div>
    </div>
  );
}

export function RoutePanel({ routes, selectedIndex, onSelect, loading, error, onRetry, onStart, onOpenElsewhere, onSearchAlong }: {
  routes: Route[];
  selectedIndex: number;
  onSelect: (k: number) => void;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onStart: () => void;
  onOpenElsewhere: () => void;
  onSearchAlong: () => void;
}) {
  const [showSteps, setShowSteps] = useState(false);
  const route = routes[selectedIndex];
  return (
    <div class="card panel" style={{ padding: "20px" }}>
      {!route && loading ? (
        <div class="row gap-12">
          <Spinner />
          <span class="body-large">Finding routes…</span>
        </div>
      ) : !route ? (
        <>
          <span class="body-large">{error ?? "No route found."}</span>
          <div class="row gap-8" style={{ paddingTop: "12px" }}>
            <Button onClick={onRetry}>Try again</Button>
            <Button kind="text" onClick={onOpenElsewhere}>Open in another app</Button>
          </div>
        </>
      ) : (
        <>
          <div class="row gap-12" style={{ alignItems: "flex-end" }}>
            <span class="headline-medium primary-text">{formatDuration(route.duration)}</span>
            <span class="body-medium variant" style={{ paddingBottom: "4px" }}>
              {formatDistance(route.distance)} · arrive {eta(route.duration)}
            </span>
          </div>
          {routes.length > 1 && (
            <div class="hscroll" style={{ paddingTop: "8px" }}>
              {routes.map((r, k) => (
                <FilterChip selected={k === selectedIndex} onClick={() => onSelect(k)}>
                  {formatDuration(r.duration)} · {formatDistance(r.distance)}
                </FilterChip>
              ))}
            </div>
          )}
          {loading && <Progress style={{ marginTop: "8px" }} />}
          <div class="row gap-8" style={{ paddingTop: "12px" }}>
            <Button icon={i("navigation-fill")} onClick={onStart}>Start</Button>
            <Button kind="outlined" icon={i("list")} onClick={() => setShowSteps(!showSteps)}>{showSteps ? "Hide steps" : "Steps"}</Button>
            <span class="spacer" />
            <IconButton icon={i("search")} label="Search along route" onClick={onSearchAlong} />
            <IconButton icon={i("open_in_new")} label="Open in another app" onClick={onOpenElsewhere} />
          </div>
          {showSteps && (
            <div class="vscroll" style={{ maxHeight: "min(280px, var(--list-max, 280px))", marginTop: "8px" }}>
              {route.maneuvers.map((m) => (
                <ListItem
                  headline={m.instruction}
                  lead={<Icon path={maneuverIcon(m)} />}
                  trail={m.distance > 0 ? <span class="label-medium">{formatDistance(m.distance)}</span> : undefined}
                  style={{ padding: "8px 0" }}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** The big next-turn banner shown at the top while navigating. */
export function NavigationBanner({ route, progress, destination, rerouting }: { route: Route | null; progress: RouteProgress | null; destination: Place; rerouting: boolean }) {
  const next = progress?.next ?? route?.maneuvers[0] ?? null;
  const arrived = progress?.arrived === true;
  // Lanes matter coming up to the junction, not kilometers before it.
  const lanes = next?.lanes ?? [];
  const showLanes = lanes.length > 1 && lanes.some((l) => !l.valid) && (progress?.distanceToNext ?? 0) < 1000;
  return (
    <div class="navigation-banner row gap-12" role="status">
      <Icon path={arrived ? i("flag-fill") : maneuverIcon(next)} size={44} />
      <div class="col" style={{ paddingLeft: "4px" }}>
        {arrived ? (
          <>
            <span class="headline-small bold">You've arrived</span>
            <span class="body-large clamp-2">{destination.name}</span>
          </>
        ) : rerouting ? (
          <span class="headline-small">Rerouting…</span>
        ) : (
          <>
            {progress && <span class="headline-small bold">{formatDistance(progress.distanceToNext)}</span>}
            <span class="body-large clamp-3">{next?.instruction ?? `Head to ${destination.name}`}</span>
            {showLanes && <LaneRow lanes={lanes} />}
          </>
        )}
      </div>
    </div>
  );
}

export function NavigationPanel({ route, progress, muted, onToggleMute, onEnd, onSearchAlong, arrival }: {
  route: Route | null;
  progress: RouteProgress | null;
  muted: boolean;
  onToggleMute: () => void;
  onEnd: () => void;
  /** Null where there's nothing to search along, like on public transport. */
  onSearchAlong: (() => void) | null;
  /** When the journey arrives, for public transport, which keeps to its timetable. */
  arrival: number | null;
}) {
  const now = useNow();
  const time = arrival != null ? Math.max((arrival - now) / 1000, 0) : progress?.remainingTime ?? route?.duration ?? 0;
  const distance = progress?.remainingDistance ?? route?.distance ?? 0;
  return (
    <div class="card panel row" style={{ padding: "20px" }}>
      <div class="col grow">
        <span class="headline-small primary-text">{formatDuration(time)}</span>
        <span class="body-medium variant">{formatDistance(distance)} · arrive {eta(time)}</span>
      </div>
      {onSearchAlong && <IconButton icon={i("search")} label="Search along route" onClick={onSearchAlong} />}
      <IconButton icon={muted ? i("volume_off-fill") : i("volume_up-fill")} label={muted ? "Turn voice on" : "Mute voice"} onClick={onToggleMute} />
      <Button kind="tonal" onClick={onEnd}>End</Button>
    </div>
  );
}

/**
 * Search along the route: pick a kind of place, or type one, and see those on the way, on the
 * map and in a list with how far ahead and how far off the route they are. Tapping one in the
 * list adds it as a stop; tapping its pin on the map points it out here ([focus]).
 */
export function AlongRoutePanel({ mode, kind, hits, loading, failed, focus, onSearch, onPick, onClose }: {
  mode: TravelMode;
  kind: PlaceKind | null;
  hits: AlongHit[];
  loading: boolean;
  failed: boolean;
  focus: Place | null;
  onSearch: (k: PlaceKind) => void;
  onPick: (p: Place) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const typed = PlaceKinds.match(text);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = hits.findIndex((h) => h.place === focus);
    (list.current?.children[k] as HTMLElement | undefined)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [focus]);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [kind]);
  return (
    <div class="card panel" style={{ padding: "8px 0" }}>
      <div class="row" style={{ padding: "0 4px 0 20px" }}>
        <div class="col grow">
          <span class="title-large">Along the route</span>
          <span class="body-small variant">
            {!kind ? "What are you looking for?" : loading && !hits.length ? `Looking for ${kind.label.toLowerCase()}…` : `${kind.label} · ${hits.length} on the way`}
          </span>
        </div>
        <IconButton icon={i("close")} label="Close" onClick={onClose} />
      </div>
      <div class="hscroll" style={{ padding: "0 16px" }}>
        {commonStops(mode).map((c) => (
          <FilterChip selected={kind?.value === c.kind.value} icon={c.icon} onClick={() => onSearch(c.kind)}>{c.label}</FilterChip>
        ))}
      </div>
      <label class="field rounded" style={{ margin: "8px 16px 4px" }}>
        <Icon path={i("search")} />
        <input
          value={text}
          placeholder='Something else, like "bakery"'
          aria-label="Search along the route"
          enterkeyhint="search"
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => e.key === "Enter" && typed[0] && onSearch(typed[0][0])}
        />
      </label>
      {text.trim() && typed.length > 0 && !typed.some(([k]) => k.value === kind?.value) &&
        typed.map(([match]) => (
          <ListItem headline={match.label} supporting="Search along the route" lead={<Icon path={kindIcon(match)} style={{ color: "var(--md-primary)" }} />} onClick={() => onSearch(match)} />
        ))}
      {loading && <Progress style={{ margin: "4px 20px" }} />}
      {kind && !(hits.length === 0 && loading) && (hits.length === 0 ? (
        <div class="variant" style={{ padding: "12px 20px" }}>
          {failed ? "Couldn't search right now. Check your connection." : `No ${kind.label.toLowerCase()} along the route`}
        </div>
      ) : (
        <div class="vscroll" ref={list} style={{ maxHeight: "min(300px, var(--list-max, 300px))" }}>
          {hits.map((hit) => {
            const focused = hit.place === focus;
            const off = hit.off < 60 ? "on the route" : `${formatDistance(hit.off)} off the route`;
            return (
              <ListItem
                class={focused ? "focused" : ""}
                headline={<span class="ellipsis" style={{ display: "block" }}>{hit.place.name}</span>}
                supporting={`${formatDistance(hit.ahead)} ahead · ${off}`}
                lead={
                  <span class="circle-badge" style={{ background: focused ? "var(--md-tertiary)" : "var(--md-tertiary-container)", color: focused ? "var(--md-on-tertiary)" : "var(--md-on-tertiary-container)" }}>
                    <Icon path={kindIcon(kind)} size={22} />
                  </span>
                }
                trail={<IconButton icon={i("add_location_alt")} label="Add as a stop" style={{ color: "var(--md-primary)" }} onClick={(e) => { e.stopPropagation(); onPick(hit.place); }} />}
                onClick={() => onPick(hit.place)}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}
