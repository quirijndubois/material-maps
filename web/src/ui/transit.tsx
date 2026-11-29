import { useEffect, useRef, useState } from "preact/hooks";
import { clock, formatDistance, formatDuration } from "../geo";
import { Icon, i } from "../icons";
import type { Place } from "../places";
import { ACCESS, type Access, type TransitAccess } from "../settings";
import {
  delayMinutes, isStreet, isWalk, rides, stopScheduled, stopTime, transitKind, transitModeIcon, TRANSIT_KIND_ICONS, TRANSIT_KINDS,
  type Departure, type Itinerary, type TransitKind, type TransitLeg, type Trip, type TripPosition, type TripRef,
} from "../transit";
import { Button, Dialog, FilterChip, IconButton, Progress, Segmented, Spinner, useNow } from "./common";

/** A line number in the operator's colors, like the signs at the stop. */
export function LineBadge({ mode, line, color, textColor }: { mode: string; line: string | null; color: string | null; textColor: string | null }) {
  const background = color ?? "var(--md-secondary-container)";
  const foreground = textColor ?? (color ? "#ffffff" : "var(--md-on-secondary-container)");
  return (
    <span class="line-badge" style={{ background, color: foreground }}>
      <Icon path={transitModeIcon(mode)} size={16} />
      {line?.trim() && <span>{line}</span>}
    </span>
  );
}

function DelayText({ minutes, realTime, cancelled }: { minutes: number; realTime: boolean; cancelled: boolean }) {
  if (cancelled) return <span class="label-medium error-text">Cancelled</span>;
  if (minutes > 0) return <span class="label-medium error-text">+{minutes}</span>;
  if (realTime) return <span class="label-medium tertiary-text">on time</span>;
  return null;
}

/** When to travel: null time means now. */
export interface TripTime {
  time: number | null;
  arriveBy: boolean;
}

/** Walk, Cycle, Drive or Taxi: how a leg of one's own is done. */
const streetVerb = (mode: string) => (mode === "BIKE" || mode === "RENTAL" ? "Cycle" : mode === "CAR" ? "Drive" : mode === "TAXI" ? "Taxi" : "Walk");

const ACCESS_ICONS: Record<Access, string> = { Bike: i("directions_bike-fill"), Car: i("directions_car-fill"), Taxi: i("local_taxi-fill") };

/** "Walk only", or what else may be used, like "Bike or car · Taxi after". */
function accessText(access: TransitAccess): string {
  if (!access.start.length && !access.end.length) return "Walk only";
  const text = (set: Access[]) => {
    const s = ACCESS.filter((a) => set.includes(a)).map((a) => a.toLowerCase()).join(" or ");
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  return [access.start.length ? text(access.start) : null, access.end.length ? `${text(access.end)} after` : null].filter((p) => p).join(" · ");
}

const legDuration = (l: { departure: number; arrival: number }) => formatDuration((l.arrival - l.departure) / 1000);

export function TransitPanel({ itineraries, selected, onSelect, tripTime, onTripTimeChange, loading, error, onRetry, onLater, onOpenTrip, access, onAccessChange, onStart }: {
  itineraries: Itinerary[];
  selected: number | null;
  onSelect: (index: number | null) => void;
  tripTime: TripTime;
  onTripTimeChange: (t: TripTime) => void;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onLater: (() => void) | null;
  onOpenTrip: (leg: TransitLeg) => void;
  access: TransitAccess;
  onAccessChange: (a: TransitAccess) => void;
  onStart: (it: Itinerary) => void;
}) {
  const [pickingTime, setPickingTime] = useState(false);
  const [pickingAccess, setPickingAccess] = useState(false);
  const itinerary = selected != null ? itineraries[selected] : null;
  return (
    <div class="card panel" style={{ padding: "12px 0" }}>
      {!itinerary && (
        <div class="row gap-8" style={{ padding: "0 16px" }}>
          <button type="button" class="chip state with-icon" onClick={() => setPickingTime(true)}>
            <Icon path={i("schedule")} size={18} />
            {tripTime.time == null ? "Leave now" : tripTime.arriveBy ? `Arrive by ${clock(tripTime.time)}` : `Depart at ${clock(tripTime.time)}`}
          </button>
          <button type="button" class="chip state with-icon" style={{ minWidth: 0, flexShrink: 1 }} onClick={() => setPickingAccess(true)}>
            <Icon path={i("tune")} size={18} />
            <span class="ellipsis">{accessText(access)}</span>
          </button>
          <span class="spacer" />
          {loading && itineraries.length > 0 && <Spinner size="medium" />}
        </div>
      )}
      {itineraries.length === 0 && loading ? (
        <div class="row gap-12" style={{ padding: "12px 20px" }}>
          <Spinner />
          <span class="body-large">Finding connections…</span>
        </div>
      ) : itineraries.length === 0 ? (
        <div class="col" style={{ padding: "8px 20px", alignItems: "flex-start" }}>
          <span class="body-large">{error ?? "No connections found."}</span>
          <Button kind="text" onClick={onRetry} class="" >Try again</Button>
        </div>
      ) : itinerary ? (
        <ItineraryDetails itinerary={itinerary} onBack={() => onSelect(null)} onOpenTrip={onOpenTrip} onStart={() => onStart(itinerary)} />
      ) : (
        <div class="vscroll" style={{ maxHeight: "var(--list-max, 380px)" }}>
          {itineraries.map((it, k) => (
            <>
              {k > 0 && <hr class="divider" style={{ margin: "0 16px" }} />}
              <ItineraryRow itinerary={it} onClick={() => onSelect(k)} />
            </>
          ))}
          {onLater && (
            <div style={{ padding: "0 8px" }}>
              <Button kind="text" onClick={onLater} disabled={loading}>{tripTime.arriveBy ? "Earlier" : "Later"}</Button>
            </div>
          )}
        </div>
      )}
      {pickingAccess && <AccessDialog initial={access} onDismiss={() => setPickingAccess(false)} onConfirm={(a) => { setPickingAccess(false); onAccessChange(a); }} />}
      {pickingTime && <TripTimeDialog initial={tripTime} onDismiss={() => setPickingTime(false)} onConfirm={(t) => { setPickingTime(false); onTripTimeChange(t); }} />}
    </div>
  );
}

function ItineraryRow({ itinerary, onClick }: { itinerary: Itinerary; onClick: () => void }) {
  const firstRide = rides(itinerary)[0];
  const none = rides(itinerary).length === 0;
  return (
    <div class="col state" role="button" tabIndex={0} onClick={onClick} style={{ padding: "12px 20px" }}>
      <div class="row">
        <span class="title-medium grow">{clock(itinerary.departure)} – {clock(itinerary.arrival)}</span>
        <span class="title-medium primary-text">{legDuration(itinerary)}</span>
      </div>
      <div class="row wrap gap-4" style={{ padding: "6px 0" }}>
        {itinerary.legs.map((leg, k) => (
          <>
            {k > 0 && <Icon path={i("chevron_right")} size={16} style={{ color: "var(--md-outline)" }} />}
            {isStreet(leg) ? (
              <span class="row variant" title={streetVerb(leg.mode)}>
                <Icon path={transitModeIcon(leg.mode)} size={18} />
                {/* Walks between rides are short; a ride or drive to the station is worth its time. */}
                {(none || !isWalk(leg)) && <span class="label-medium">{legDuration(leg)}</span>}
              </span>
            ) : (
              <LineBadge mode={leg.mode} line={leg.line} color={leg.color} textColor={leg.textColor} />
            )}
          </>
        ))}
      </div>
      {firstRide && (
        <div class="row gap-4">
          <span class="body-small variant ellipsis">
            {clock(firstRide.departure)} from {firstRide.fromName}
            {firstRide.fromTrack ? ` · platform ${firstRide.fromTrack}` : ""}
          </span>
          <DelayText minutes={delayMinutes(firstRide.departure, firstRide.scheduledDeparture)} realTime={firstRide.realTime} cancelled={firstRide.cancelled} />
        </div>
      )}
    </div>
  );
}

function ItineraryDetails({ itinerary, onBack, onOpenTrip, onStart }: { itinerary: Itinerary; onBack: () => void; onOpenTrip: (l: TransitLeg) => void; onStart: () => void }) {
  return (
    <>
      <div class="row" style={{ padding: "0 20px 0 4px" }}>
        <IconButton icon={i("arrow_back")} label="All connections" onClick={onBack} />
        <span class="title-medium grow">{clock(itinerary.departure)} – {clock(itinerary.arrival)}</span>
        <span class="body-medium variant">
          {legDuration(itinerary)}
          {itinerary.transfers > 0 ? ` · ${itinerary.transfers}× transfer` : ""}
        </span>
      </div>
      <div class="vscroll" style={{ maxHeight: "min(330px, var(--list-max, 330px))" }}>
        {itinerary.legs.map((leg) => <LegRow leg={leg} onClick={leg.tripId ? () => onOpenTrip(leg) : null} />)}
      </div>
      <div style={{ padding: "8px 20px 0" }}>
        <Button icon={i("navigation-fill")} onClick={onStart}>Start</Button>
      </div>
    </>
  );
}

function LegRow({ leg, onClick }: { leg: TransitLeg; onClick: (() => void) | null }) {
  return (
    <div class={`row-top ${onClick ? "state" : ""}`} role={onClick ? "button" : undefined} onClick={onClick ?? undefined} style={{ padding: "8px 20px" }}>
      <span class={`label-large ${leg.cancelled ? "strike" : ""}`} style={{ width: "56px", flex: "none" }}>{clock(leg.departure)}</span>
      <div class="col grow">
        {isStreet(leg) ? (
          <div class="row gap-8 variant">
            <Icon path={transitModeIcon(leg.mode)} size={18} />
            <span class="body-medium">
              {streetVerb(leg.mode)} {legDuration(leg)}
              {leg.distance != null ? ` (${formatDistance(leg.distance)})` : ""} to{" "}
              {/* Where a car is parked or one is dropped off: a spot by the stop. */}
              {leg.toName === "END" ? "destination" : leg.toName === "" ? (leg.mode === "CAR" ? "a car park" : "the stop") : leg.toName}
            </span>
          </div>
        ) : (
          <>
            <span class="body-medium medium">
              {leg.fromName}
              {leg.fromTrack ? ` · platform ${leg.fromTrack}` : ""}
            </span>
            <div class="row gap-8" style={{ padding: "4px 0" }}>
              <LineBadge mode={leg.mode} line={leg.line} color={leg.color} textColor={leg.textColor} />
              <span class="body-medium ellipsis">{leg.headsign ? `to ${leg.headsign}` : leg.agency ?? ""}</span>
              <DelayText minutes={delayMinutes(leg.departure, leg.scheduledDeparture)} realTime={leg.realTime} cancelled={leg.cancelled} />
            </div>
            <span class="body-small variant">
              {leg.stops > 0 ? `${leg.stops + 1} stops · ` : ""}
              {legDuration(leg)}
            </span>
            <span class="body-small variant" style={{ paddingTop: "2px" }}>
              Get off at {leg.toName} · {clock(leg.arrival)}
              {leg.toTrack ? ` · platform ${leg.toTrack}` : ""}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

/** Ways besides walking to get to the first stop and on from the last, any of them combined. */
function AccessDialog({ initial, onDismiss, onConfirm }: { initial: TransitAccess; onDismiss: () => void; onConfirm: (a: TransitAccess) => void }) {
  const [access, setAccess] = useState(initial);
  const choices = (title: string, chosen: Access[], labels: Record<Access, string>, onChange: (a: Access[]) => void) => (
    <>
      <div class="title-small" style={{ padding: "8px 0 4px" }}>{title}</div>
      <div class="row wrap gap-8">
        {ACCESS.map((option) => {
          const on = chosen.includes(option);
          return (
            <FilterChip selected={on} icon={ACCESS_ICONS[option]} onClick={() => onChange(on ? chosen.filter((a) => a !== option) : [...chosen, option])}>
              {labels[option]}
            </FilterChip>
          );
        })}
      </div>
    </>
  );
  return (
    <Dialog
      title="Getting to and from stops"
      onDismiss={onDismiss}
      actions={
        <>
          <Button kind="text" onClick={onDismiss}>Cancel</Button>
          <Button kind="text" onClick={() => onConfirm(access)}>Done</Button>
        </>
      }
    >
      <div class="body-medium variant">Walking is always an option. Pick what else you'd use; the fastest journeys show.</div>
      {choices("To the first stop", access.start, { Bike: "Bike", Car: "Park & ride", Taxi: "Taxi" }, (start) => setAccess({ ...access, start }))}
      {choices("From the last stop", access.end, { Bike: "Bike", Car: "Car", Taxi: "Taxi" }, (end) => setAccess({ ...access, end }))}
    </Dialog>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

function TripTimeDialog({ initial, onDismiss, onConfirm }: { initial: TripTime; onDismiss: () => void; onConfirm: (t: TripTime) => void }) {
  const start = new Date(initial.time ?? Date.now());
  const [time, setTime] = useState(`${pad(start.getHours())}:${pad(start.getMinutes())}`);
  const [day, setDay] = useState(`${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`);
  const [arriveBy, setArriveBy] = useState(initial.arriveBy);
  const confirm = () => {
    const [h, m] = time.split(":").map(Number);
    const [y, mo, d] = day.split("-").map(Number);
    const picked = new Date(y, mo - 1, d, h, m, 0);
    // A time well in the past most likely means tomorrow.
    if (picked.getTime() < Date.now() - 3_600_000 && day === `${new Date().getFullYear()}-${pad(new Date().getMonth() + 1)}-${pad(new Date().getDate())}`) {
      picked.setDate(picked.getDate() + 1);
    }
    onConfirm({ time: picked.getTime(), arriveBy });
  };
  return (
    <Dialog
      onDismiss={onDismiss}
      narrow
      actions={
        <>
          <Button kind="text" onClick={() => onConfirm({ time: null, arriveBy: false })}>Leave now</Button>
          <Button kind="text" onClick={confirm}>OK</Button>
        </>
      }
    >
      <div style={{ paddingBottom: "16px" }}>
        <Segmented options={[{ value: false, label: "Depart at" }, { value: true, label: "Arrive by" }]} selected={arriveBy} onSelect={setArriveBy} />
      </div>
      <div class="col gap-12">
        <label class="field">
          <input type="time" value={time} onInput={(e) => setTime(e.currentTarget.value)} aria-label="Time" style={{ fontSize: "32px" }} />
        </label>
        <label class="field">
          <input type="date" value={day} onInput={(e) => setDay(e.currentTarget.value)} aria-label="Day" />
        </label>
      </div>
    </Dialog>
  );
}

/** "now", "in 4 min" or a clock time for later. */
function untilText(millis: number, now: number): string {
  const minutes = Math.trunc((millis - now) / 60_000);
  if (minutes <= 0) return "now";
  if (minutes < 60) return `in ${minutes} min`;
  return clock(millis);
}

/** Live departures for a stop or station, shown on its place card, with a tab per kind of transport. */
export function DepartureBoard({ departures: all, loading, onOpenTrip }: { departures: Departure[] | null; loading: boolean; onOpenTrip: (d: Departure) => void }) {
  const now = useNow();
  // Leaves out what has left by now; the list is only fetched now and then.
  const departures = all?.filter((d) => d.time > now - 60_000) ?? null;
  const kinds = TRANSIT_KINDS.filter((k) => departures?.some((d) => transitKind(d.mode) === k));
  const [chosen, setChosen] = useState<TransitKind | null>(null);
  const active = chosen && kinds.includes(chosen) ? chosen : kinds[0];
  return (
    <div class="col" style={{ paddingTop: "16px", paddingRight: "12px" }}>
      <div class="row">
        <span class="title-small grow">Departures</span>
        {loading && <Spinner size="small" />}
      </div>
      {departures == null ? (
        loading ? <Progress style={{ marginTop: "12px" }} /> : <span class="body-medium variant" style={{ paddingTop: "8px" }}>Couldn't load departures.</span>
      ) : departures.length === 0 ? (
        <span class="body-medium variant" style={{ paddingTop: "8px" }}>No departures in the next while.</span>
      ) : (
        <>
          {kinds.length > 1 && (
            <div class="tabs" role="tablist" style={{ marginTop: "4px" }}>
              {kinds.map((k) => (
                <button type="button" role="tab" aria-selected={k === active} class={`tab state ${k === active ? "selected" : ""}`} onClick={() => setChosen(k)}>
                  <Icon path={TRANSIT_KIND_ICONS[k]} size={18} />
                  {k}
                </button>
              ))}
            </div>
          )}
          <div style={{ paddingTop: "4px" }}>
            {departures.filter((d) => transitKind(d.mode) === active).map((d) => <DepartureRow d={d} now={now} onClick={() => onOpenTrip(d)} />)}
          </div>
        </>
      )}
    </div>
  );
}

function DepartureRow({ d, now, onClick }: { d: Departure; now: number; onClick: () => void }) {
  const delay = delayMinutes(d.time, d.scheduled);
  return (
    <div class={`row ${d.tripId ? "state" : ""}`} role={d.tripId ? "button" : undefined} onClick={d.tripId ? onClick : undefined} style={{ padding: "6px 0", borderRadius: "8px" }}>
      <div style={{ width: "88px", flex: "none" }}>
        <LineBadge mode={d.mode} line={d.line} color={d.color} textColor={d.textColor} />
      </div>
      <div class="col grow">
        <span class={`body-medium ellipsis ${d.cancelled ? "strike" : ""}`}>{d.headsign}</span>
        {d.track && <span class="body-small variant">Platform {d.track}</span>}
      </div>
      <div class="col" style={{ alignItems: "flex-end", paddingLeft: "8px" }}>
        <span class="label-large primary-text">{untilText(d.time, now)}</span>
        <div class="row gap-4">
          {delay > 0 && !d.cancelled && <span class="label-small variant strike">{clock(d.scheduled)}</span>}
          <DelayText minutes={delay} realTime={d.realTime} cancelled={d.cancelled} />
        </div>
      </div>
    </div>
  );
}

/** The next few departures from a saved stop, for the search panel. */
export function SavedStopDepartures({ stop, departures, onOpenTrip }: { stop: Place; departures: Departure[] | undefined; onOpenTrip: (d: Departure) => void }) {
  const now = useNow();
  const upcoming = departures?.filter((d) => d.time > now - 60_000);
  return (
    <div class="col" style={{ padding: "6px 16px" }}>
      <span class="body-large medium ellipsis">{stop.name}</span>
      {upcoming == null ? (
        <Progress style={{ margin: "8px 0" }} />
      ) : upcoming.length === 0 ? (
        <span class="body-small variant">No departures soon</span>
      ) : (
        upcoming.slice(0, 3).map((d) => <DepartureRow d={d} now={now} onClick={() => onOpenTrip(d)} />)
      )}
    </div>
  );
}

const STOP_ROW_HEIGHT = 52;

/** Every stop of a bus, train or tram run, with times and where the vehicle should be now. */
export function TripPanel({ tripRef, trip, now, error, onBack, onRetry }: { tripRef: TripRef; trip: Trip | null; now: number; error: string | null; onBack: () => void; onRetry: () => void }) {
  return (
    <div class="card panel" style={{ padding: "8px 0" }}>
      <div class="row gap-8" style={{ padding: "0 20px 0 4px" }}>
        <IconButton icon={i("arrow_back")} label="Back" onClick={onBack} />
        <LineBadge mode={tripRef.mode} line={tripRef.line} color={tripRef.color} textColor={tripRef.textColor} />
        <div class="col grow">
          <span class="title-medium ellipsis">{trip?.headsign ?? tripRef.headsign ? `to ${trip?.headsign ?? tripRef.headsign}` : ""}</span>
          {trip && <span class="body-small variant ellipsis">{[trip.agency, trip.realTime ? "live times" : "timetable"].filter((p) => p).join(" · ")}</span>}
        </div>
      </div>
      {!trip && error ? (
        <div class="col" style={{ padding: "8px 20px", alignItems: "flex-start" }}>
          <span class="body-large">{error}</span>
          <Button kind="text" onClick={onRetry}>Try again</Button>
        </div>
      ) : !trip ? (
        <div class="row gap-12" style={{ padding: "12px 20px" }}>
          <Spinner />
          <span class="body-large">Loading stops…</span>
        </div>
      ) : (
        <>
          {trip.cancelled && <div class="label-large error-text" style={{ padding: "4px 20px" }}>This trip is cancelled</div>}
          <TripStops trip={trip} boardingStopId={tripRef.boardingStopId} position={trip.position(now)} />
        </>
      )}
    </div>
  );
}

function TripStops({ trip, boardingStopId, position }: { trip: Trip; boardingStopId: string | null; position: TripPosition }) {
  const lineColor = trip.color ?? "var(--md-primary)";
  const last = trip.stops.length - 1;
  // The last stop the vehicle reached; -1 before it sets off, everything once it's done.
  const reached = position.kind === "NotStarted" ? -1 : position.kind === "AtStop" ? position.index : position.kind === "Between" ? position.after : last;
  const boarding = trip.stops.findIndex((s) => s.stopId === boardingStopId);
  const list = useRef<HTMLDivElement>(null);
  // Open on where the vehicle is now, or else on the user's stop.
  useEffect(() => {
    const focus = reached >= 0 && reached < last ? reached : boarding;
    if (focus > 0 && list.current) list.current.scrollTop = (focus - 1) * STOP_ROW_HEIGHT;
  }, [trip.stops.length]);
  return (
    <div class="vscroll" ref={list} style={{ maxHeight: "min(380px, var(--list-max, 380px))" }}>
      {trip.stops.map((stop, k) => {
        const vehicleHere = position.kind === "AtStop" ? position.index === k : position.kind === "Between" ? position.after === k : position.kind === "NotStarted" && k === 0;
        // How far below this stop's dot the vehicle is, as a share of a row.
        const vehicleOffset = position.kind === "Between" ? position.fraction : 0;
        const passed = k <= reached && !(position.kind === "AtStop" && k === reached);
        const delay = delayMinutes(stopTime(stop), stopScheduled(stop));
        const big = k === 0 || k === last || k === boarding;
        const r = big ? 7 : 5;
        const note = [k === boarding ? "Your stop" : null, stop.track ? `Platform ${stop.track}` : null, stop.cancelled ? "Cancelled" : null].filter((p) => p).join(" · ");
        const faded = "color-mix(in srgb, var(--md-on-surface-variant) 60%, transparent)";
        const passedLine = `color-mix(in srgb, ${lineColor} 35%, transparent)`;
        return (
          <div class="stop-row">
            <div class="times">
              <span
                class={`label-large ${stop.cancelled ? "strike" : ""}`}
                style={{ color: stop.cancelled || delay > 0 ? "var(--md-error)" : passed ? faded : "var(--md-on-surface)" }}
              >
                {clock(stopTime(stop))}
              </span>
              {delay !== 0 && !stop.cancelled && <span class="label-small variant strike">{clock(stopScheduled(stop))}</span>}
            </div>
            <div class="line">
              <svg width="36" height={STOP_ROW_HEIGHT} style={{ position: "absolute", inset: 0 }}>
                {k > 0 && <line x1="18" y1="0" x2="18" y2={STOP_ROW_HEIGHT / 2} stroke={k <= reached ? passedLine : lineColor} stroke-width="4" />}
                {k < last && <line x1="18" y1={STOP_ROW_HEIGHT / 2} x2="18" y2={STOP_ROW_HEIGHT} stroke={k < reached ? passedLine : lineColor} stroke-width="4" />}
                <circle cx="18" cy={STOP_ROW_HEIGHT / 2} r={r} fill={passed ? passedLine : lineColor} />
                <circle cx="18" cy={STOP_ROW_HEIGHT / 2} r={r - 2} fill="#fff" />
              </svg>
              {vehicleHere && (
                <span class="vehicle" style={{ background: lineColor, top: `${STOP_ROW_HEIGHT / 2 - 12 + STOP_ROW_HEIGHT * vehicleOffset}px` }} title="Now here">
                  <Icon path={transitModeIcon(trip.mode)} size={16} />
                </span>
              )}
            </div>
            <div class="col grow">
              <span class={`body-medium ellipsis ${k === boarding ? "bold" : ""} ${stop.cancelled ? "strike" : ""}`} style={{ color: passed ? faded : undefined }}>
                {stop.name}
              </span>
              {note && <span class={`body-small ${stop.cancelled ? "error-text" : "variant"}`}>{note}</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
