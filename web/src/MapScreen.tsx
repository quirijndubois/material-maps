import { Map as MapLibre, type MapGeoJSONFeature } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { AlongRoute, type AlongHit } from "./alongRoute";
import { Nominatim, Overpass, Wikipedia, type PlaceDetails, type WikiSummary } from "./details";
import { boundsContains, boundsOf, boxAround, distanceKm, formatCoordinates, isAbort, ll, metersBetween, sleep, type Bounds, type LatLng } from "./geo";
import { Icon, i } from "./icons";
import { parseMapLink } from "./links";
import { Loading, useLoading } from "./loading";
import { Compass, Location, Voice, WakeLock, type Fix } from "./location";
import { AreaCache, areaPins, busRoutes, BUS_ZOOM, hideBuses, hidePins, PINS_LAYER, PINS_ZOOM, showBuses, showPins, showTilePins, TILE_PINS_LAYER, WIKI_ZOOM, type AreaPin } from "./map/areaOverlays";
import {
  ACCURACY_SOURCE, addAppLayers, ALONG_LAYER, ALONG_SOURCE, ALT_ROUTE_DOTS_LAYER, ALT_ROUTE_LAYER, ALT_ROUTE_SOURCE, collection, EMPTY, legFeatures, lineString,
  MEASURE_LINE_SOURCE, MEASURE_POINTS_SOURCE, point, RESULTS_LAYER, RESULTS_SOURCE, ROUTE_SOURCE, RouteAhead, SAVED_LAYER, SAVED_SOURCE, setData, showWalking,
  TRANSIT_RIDE_SOURCE, TRANSIT_WALK_SOURCE, TRIP_LINE_SOURCE, TRIP_STOPS_SOURCE, TRIP_VEHICLE_SOURCE, uprightLabels,
} from "./map/appLayers";
import { DarkStyle, palette, withoutLabels } from "./map/darkStyle";
import { applyLayers, RAIN_FRAMES, SATELLITE_PREVIEW_STYLE, showCams, showField, showFrames, showReadings, showSatellite, showWind } from "./map/layers";
import { SelectedPin, UserMarker } from "./map/markers";
import { installProtocols } from "./map/protocols";
import { inMapTiles, isPins, OVERLAYS, overlay } from "./overlays";
import { PlaceKinds, SURE, type Category, type PlaceKind } from "./placeKinds";
import { containing, isSameAs, RecentPlaces, SavedPlaces, Shortcuts, type Place, type PlaceList, type Shortcut } from "./places";
import { PoiTiles } from "./poiTiles";
import { Route, RouteError, Valhalla, type RouteProgress, type SpeedLimits, type TravelMode } from "./routing";
import { Geocoder, ResultRanking } from "./search";
import { MAP_STYLES, type MapStyle, type Settings } from "./settings";
import type { Scheme } from "./theme";
import {
  departureRadius, departureTripRef, itineraryToRoute, legTripRef, stopPlace, Transitous, Trip,
  type Departure, type Itinerary, type TransitKind, type TripRef,
} from "./transit";
import { Chip, IconButton, toast, useBack } from "./ui/common";
import { AlongRoutePanel, Compass as CompassButton, DirectionsHeader, NavigationBanner, NavigationPanel, RoutePanel, Speedometer, SpeedLimitSign } from "./ui/directions";
import { LayersSheet, LoadingPill, TimeSlider } from "./ui/layers";
import {
  KindRow, MeasurePanel, PickOnMapPanel, PlaceCard, PlaceListPanel, PlacePicker, PlaceRow, QuickChips, RecentsSection, ResultsPanel, SavedListsSection, SaveToListSheet, SearchHint,
} from "./ui/places";
import { CreditsButton, CreditsSheet, SettingsSheet, VehicleSheet } from "./ui/settings";
import { DepartureBoard, SavedStopDepartures, TransitPanel, TripPanel, type TripTime } from "./ui/transit";
import { useSize } from "./ui/sheet";
import { vehicleModel } from "./vehicles";
import { Cams, fieldOf, Forecast, ForecastTimes, Luchtmeetnet, OpenMeteo, RainRadar, RecentTimes, Satellite, SensorCommunity, type Reading } from "./weather";
import { load, save } from "./storage";

/** How the camera follows the user: not at all, north up (or along the route), or turning with the phone. */
type Follow = "Off" | "Following" | "Compass";
type Panel = "None" | "Place" | "List" | "Results" | "Route" | "Along" | "Navigation" | "Trip" | "Measure" | "PickOnMap";
/** What the place picker is choosing a place for. */
type PickFor = "Stop" | "Home" | "Work" | "Origin" | "Destination";

/** From this screen width on (landscape phones, tablets), panels go in a column on the left. */
const WIDE = 600;
const SIDE_PANEL = 400;
/** From this width on, with a mouse, the layout is a desktop one. */
const DESKTOP = 900;
/** How close the location button zooms in, unless already closer. */
const FOLLOW_ZOOM = 16;
/** Marks a [Place] that stands for where the user was, as a destination after swapping. */
const MY_LOCATION_KEY = "my-location";

const pickTitle = (p: PickFor) =>
  ({ Stop: "Add a stop", Home: "Set home", Work: "Set work", Origin: "Choose starting point", Destination: "Choose destination" })[p];

/** A place with no name, just where it is on the map. */
const droppedPin = (at: LatLng): Place => ({ name: "Dropped pin", subtitle: formatCoordinates(at.lat, at.lon), lat: at.lat, lon: at.lon });

/** A tapped POI from the map style. */
function poiPlace(feature: MapGeoJSONFeature, tap: LatLng): Place | null {
  const props = feature.properties ?? {};
  const name = typeof props.name === "string" && props.name.trim() ? props.name : null;
  if (!name) return null;
  const coords = feature.geometry.type === "Point" ? feature.geometry.coordinates : null;
  const lat = coords?.[1] ?? tap.lat;
  const lon = coords?.[0] ?? tap.lon;
  const kind = props.class as string | undefined;
  const subclass = props.subclass as string | undefined;
  if (kind === "bus") return stopPlace(name, lat, lon, new Set<TransitKind>(["Bus"]));
  if (kind === "rail" || kind === "railway") {
    const k: TransitKind = subclass === "subway" || subclass === "subway_entrance" ? "Metro" : subclass === "tram_stop" ? "Tram" : "Train";
    return stopPlace(name, lat, lon, new Set([k]));
  }
  return { name, subtitle: "", lat, lon, type: subclass ?? kind ?? null, poiClass: kind ?? null };
}

/**
 * How far to zoom the driving view: close in town, further out the faster the road, so there's
 * always some seconds of road ahead on screen. Coming up to a turn it zooms back in to show it.
 */
function drivingZoom(speed: number, p: RouteProgress): number {
  // 17.5 up to about 30 km/h, down to 15 at about 120 km/h.
  const bySpeed = 17.5 - Math.min(Math.max((speed - 8) / 25, 0), 1) * 2.5;
  const turnSoon = p.next != null && !p.arrived && p.distanceToNext < Math.max(200, speed * 10);
  return turnSoon ? Math.max(bySpeed, 16.5) : bySpeed;
}

/** Shows the place in another maps app, where the device has one, or else on OpenStreetMap. */
function openPlaceElsewhere(p: Place) {
  if (/Android/i.test(navigator.userAgent)) location.href = `geo:${p.lat},${p.lon}?q=${p.lat},${p.lon}(${encodeURIComponent(p.name)})`;
  else if (/iPhone|iPad/i.test(navigator.userAgent)) location.href = `https://maps.apple.com/?ll=${p.lat},${p.lon}&q=${encodeURIComponent(p.name)}`;
  else window.open(`https://www.openstreetmap.org/?mlat=${p.lat.toFixed(6)}&mlon=${p.lon.toFixed(6)}#map=17/${p.lat.toFixed(6)}/${p.lon.toFixed(6)}`, "_blank", "noopener");
}

async function sharePlace(p: Place) {
  const link = `https://www.openstreetmap.org/?mlat=${p.lat.toFixed(6)}&mlon=${p.lon.toFixed(6)}#map=17/${p.lat.toFixed(6)}/${p.lon.toFixed(6)}`;
  const text = [p.name, p.subtitle, link].filter((t) => t).join("\n");
  if (navigator.share) {
    await navigator.share({ title: p.name, text }).catch(() => {});
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast("Link copied");
  } catch {
    toast("Couldn't share this place");
  }
}

function download(name: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/geo+json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const subtitleOf = (address: Place) => [address.name, address.subtitle].filter((t) => t).join(", ");

export function MapScreen({ settings, onSettingsChange, darkMap, colors, mapColors }: {
  settings: Settings;
  onSettingsChange: (s: Settings) => void;
  darkMap: boolean;
  colors: Scheme;
  /** The scheme the map is drawn in, which can differ from the app's. */
  mapColors: Scheme;
}) {
  const accent = colors.primary;
  const [rootRef, screen] = useSize<HTMLDivElement>();
  const wide = screen.width >= WIDE;
  // A mouse and a big window: panels go under the search bar, and the map gets zoom buttons.
  const desktop = useMemo(() => window.matchMedia("(pointer: fine)").matches, []) && screen.width >= DESKTOP;
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre | null>(null);
  const [map, setMap] = useState<MapLibre | null>(null);
  /** Counts loaded styles; effects that add to the style run again for each. */
  const [styleVersion, setStyleVersion] = useState(0);
  const [bearing, setBearing] = useState(0);
  const [tilt, setTilt] = useState(0);
  const [topRef, topSize] = useSize<HTMLDivElement>();
  const topChrome = topSize.height + 8;

  const [selected, setSelected] = useState<Place | null>(null);
  const [lastShownPlace, setLastShownPlace] = useState<Place | null>(null);
  const [follow, setFollowState] = useState<Follow>("Off");
  const [hereFix, setHere] = useState<Fix | null>(Location.last);
  const [locationDenied, setLocationDenied] = useState(false);

  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [results, setResults] = useState<Place[]>([]);
  const [resultsFor, setResultsFor] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [recents, setRecents] = useState(RecentPlaces.load);
  const [lists, setLists] = useState(SavedPlaces.load);
  const [openListId, setOpenListId] = useState<string | null>(null);
  const [lastListId, setLastListId] = useState<string | null>(null);
  const [savingPlace, setSavingPlace] = useState<Place | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showLayers, setShowLayers] = useState(false);
  const [showVehicles, setShowVehicles] = useState(false);
  const [showCredits, setShowCredits] = useState(false);
  const [shortcuts, setShortcuts] = useState(Shortcuts.load);
  const [picking, setPicking] = useState<PickFor | null>(null);
  const [categoryLoading, setCategoryLoading] = useState<Category | null>(null);
  const [kindLoading, setKindLoading] = useState<PlaceKind | null>(null);
  // Kinds of places the search text could mean ("supermarket"), and the search text that's just
  // the name of the kind being shown, which shouldn't then be searched as text.
  const [kindMatches, setKindMatches] = useState<[PlaceKind, number][]>([]);
  const [kindQuery, setKindQuery] = useState<string | null>(null);
  const [details, setDetails] = useState<PlaceDetails | null>(null);
  const [wiki, setWiki] = useState<WikiSummary | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  // Measuring distance: the points placed so far, or null when not measuring, and the map point
  // under the crosshair, where the next one would go.
  const [measure, setMeasure] = useState<LatLng[] | null>(null);
  const [lastMeasure, setLastMeasure] = useState<LatLng[]>([]);
  const [aim, setAim] = useState<LatLng | null>(null);
  // Choosing a place for directions on the map: what it's for, and the address under the crosshair.
  const [pickingOnMap, setPickingOnMap] = useState<PickFor | null>(null);
  const [lastPickingOnMap, setLastPickingOnMap] = useState<PickFor>("Origin");
  const [aimedPlace, setAimedPlace] = useState<Place | null>(null);
  const [savedStopDepartures, setSavedStopDepartures] = useState(new Map<string, Departure[]>());

  const [directionsTo, setDirectionsTo] = useState<Place | null>(null);
  // Where directions start; null for the user's location.
  const [directionsFrom, setDirectionsFrom] = useState<Place | null>(null);
  // Places to pass on the way, in order.
  const [stops, setStops] = useState<Place[]>([]);
  const [lastDestination, setLastDestination] = useState<Place | null>(null);
  const [travelMode, setTravelMode] = useState<TravelMode>(() => load<TravelMode>("travel-mode", "Car"));
  const [routes, setRoutes] = useState<Route[]>([]);
  const [routeIndex, setRouteIndex] = useState(0);
  const [routing, setRouting] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeRequest, setRouteRequest] = useState(0);
  const [navigating, setNavigating] = useState(false);
  /**
   * Walking is navigated differently: the map turns with the phone and the dot sits where the
   * GPS puts it. Public transport is navigated the same way, being mostly on foot.
   */
  const walking = travelMode === "Walk" || travelMode === "Transit";
  /** While navigating a public transport journey: it, and it as a route to follow. */
  const [navItinerary, setNavItinerary] = useState<Itinerary | null>(null);
  const [transitRoute, setTransitRoute] = useState<Route | null>(null);
  const [progress, setProgress] = useState<RouteProgress | null>(null);
  const [speedLimits, setSpeedLimits] = useState<SpeedLimits | null>(null);
  const [showAlong, setShowAlong] = useState(false);
  const [alongKind, setAlongKind] = useState<PlaceKind | null>(null);
  const [alongHits, setAlongHits] = useState<AlongHit[]>([]);
  const [alongLoading, setAlongLoading] = useState(false);
  const [alongFailed, setAlongFailed] = useState(false);
  const [alongFocus, setAlongFocus] = useState<Place | null>(null);
  const [passedStops, setPassedStops] = useState<Place[]>([]);
  const [overview, setOverview] = useState(false);
  const [beforeOverview, setBeforeOverview] = useState<{ center: [number, number]; zoom: number; bearing: number; pitch: number } | null>(null);
  const [itineraries, setItineraries] = useState<Itinerary[]>([]);
  const [itineraryIndex, setItineraryIndex] = useState<number | null>(null);
  const [transitNextPage, setTransitNextPage] = useState<string | null>(null);
  const [tripTime, setTripTime] = useState<TripTime>({ time: null, arriveBy: false });

  // What the map shows once it has settled, for the overlays looked up for the view.
  const [viewArea, setViewArea] = useState<[Bounds, number] | null>(null);
  const [areaPinList, setAreaPinList] = useState<AreaPin[]>([]);
  const [recentTimes, setRecentTimes] = useState<number[]>([]);
  const [recentPicked, setRecentPicked] = useState<number | null>(null);
  const [rainFrames, setRainFrames] = useState<{ time: number; tiles: string }[]>([]);
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [forecastPicked, setForecastPicked] = useState<number | null>(null);
  const [airStations, setAirStations] = useState<Reading[]>([]);
  const [airSensors, setAirSensors] = useState<Awaited<ReturnType<typeof SensorCommunity.all>> | null>(null);
  const [resultsOnMap, setResultsOnMap] = useState(false);
  const [mapResults, setMapResults] = useState<Place[]>([]);
  const [departures, setDepartures] = useState<Departure[] | null>(null);
  const [departuresLoading, setDeparturesLoading] = useState(false);
  // A bus, train or tram run opened from departures or a journey.
  const [openTrip, setOpenTrip] = useState<TripRef | null>(null);
  const [lastTrip, setLastTrip] = useState<TripRef | null>(null);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [tripError, setTripError] = useState<string | null>(null);
  const [tripRequest, setTripRequest] = useState(0);
  const [tripNow, setTripNow] = useState(Date.now());
  const loading = useLoading();

  const savedOnMap = useMemo(() => {
    if (!settings.showSaved) return [];
    const seen = new Set<string>();
    return lists.flatMap((l) => l.places).filter((p) => {
      const k = `${p.name}|${p.lat}|${p.lon}`;
      return seen.has(k) ? false : (seen.add(k), true);
    });
  }, [lists, settings.showSaved]);
  const savedStops = useMemo(() => {
    const seen = new Set<string>();
    return lists.flatMap((l) => l.places).filter((p) => departureRadius(p) != null && (seen.has(p.name) ? false : (seen.add(p.name), true)));
  }, [lists]);

  useEffect(() => void (measure && setLastMeasure(measure)), [measure]);
  useEffect(() => void (pickingOnMap && setLastPickingOnMap(pickingOnMap)), [pickingOnMap]);
  useEffect(() => save("travel-mode", travelMode), [travelMode]);

  /** Everything event handlers registered once need, as it is now. */
  const live = useRef<any>({});
  // The camera and the arrow, moved every frame (see the frame loop below).
  const cam = useRef({
    follow: "Off" as Follow,
    /** One of our own camera moves is under way; following waits for it. */
    flying: false,
    flight: 0,
    targetZoom: null as number | null,
    from: null as LatLng | null,
    to: null as LatLng | null,
    glideStart: 0,
    glideLength: 1000,
    lastFixAt: 0,
    heading: null as number | null,
  });
  const userMarker = useRef<UserMarker | null>(null);
  const selectedPin = useRef<SelectedPin | null>(null);
  const routeAhead = useRef(new RouteAhead());

  const setFollow = (f: Follow) => {
    cam.current.follow = f;
    setFollowState(f);
  };

  const myLocation = (): LatLng | null => (Location.last ? ll(Location.last.lat, Location.last.lon) : null);
  const mapCenter = (): LatLng | null => {
    const c = mapRef.current?.getCenter();
    return c ? ll(c.lat, c.lng) : null;
  };

  /** Our own camera move: following the user waits for it to end. */
  const fly = (options: Record<string, unknown>, duration = 700) => {
    const m = mapRef.current;
    if (!m) return;
    const flight = ++cam.current.flight;
    cam.current.flying = true;
    m.easeTo({ ...options, duration, essential: true } as any);
    m.once("moveend", () => {
      if (cam.current.flight === flight) cam.current.flying = false;
    });
  };

  const stopTracking = () => {
    cam.current.flight++;
    cam.current.flying = false;
    if (cam.current.follow !== "Off") setFollow("Off");
  };

  /** The padding the driving and walking views keep the user low on screen with. */
  const navPadding = (part: number) => {
    const m = mapRef.current;
    const h = m?.getContainer().clientHeight ?? 0;
    return { top: h * part, left: live.current.wide ? SIDE_PANEL + 32 : 0, right: 0, bottom: 0 };
  };

  /** Centers on the user and follows them: at street zoom, or turning with the route while navigating. */
  const followMe = () => {
    const m = mapRef.current;
    const fix = Location.last;
    if (!m) return;
    if (!fix) {
      Location.start(live.current.navigating);
      setFollow("Following");
      return;
    }
    setOverview(false);
    const center: [number, number] = [fix.lon, fix.lat];
    if (live.current.navigating && live.current.walking) {
      // On foot: turning with the phone, a little tilted, the user a bit below the middle.
      Compass.start();
      cam.current.targetZoom = null;
      fly({ center, zoom: 18, pitch: 30, bearing: Compass.heading ?? m.getBearing(), padding: navPadding(0.25) });
      setFollow("Compass");
    } else if (live.current.navigating) {
      // The driving view: heading up, tilted, with the user low on screen to see the road ahead.
      cam.current.targetZoom = 17;
      fly({ center, zoom: 17, pitch: 50, bearing: cam.current.heading ?? fix.course ?? m.getBearing(), padding: navPadding(0.4) });
      setFollow("Following");
    } else {
      cam.current.targetZoom = null;
      fly({ center, zoom: Math.max(m.getZoom(), FOLLOW_ZOOM), padding: { top: 0, left: 0, right: 0, bottom: 0 } });
      setFollow("Following");
    }
  };

  /**
   * The location button: center on the user at street zoom and follow them; again to turn the
   * map with the phone; again to go back to north up, still following.
   */
  const onLocateClick = () => {
    if (locationDenied) {
      toast("Allow location access in your browser to see where you are");
      return;
    }
    if (!Location.last || navigating || follow === "Off") {
      Location.start(navigating);
      followMe();
      return;
    }
    if (follow === "Following") {
      Compass.start();
      fly({ bearing: Compass.heading ?? mapRef.current!.getBearing() }, 500);
      setFollow("Compass");
    } else {
      fly({ bearing: 0 }, 500);
      setFollow("Following");
    }
  };

  const select = (p: Place, zoom: number | null = 16) => {
    setSelected(p);
    setExpanded(false);
    (document.activeElement as HTMLElement | null)?.blur();
    stopTracking();
    fly(zoom != null ? { center: [p.lon, p.lat], zoom } : { center: [p.lon, p.lat] });
  };

  const pickResult = (p: Place) => {
    setQuery(p.name);
    setRecents(RecentPlaces.add(p));
    select(p);
  };

  /** Room to leave around things fitted on the map: for the panel, which takes [bottomSpace] px at the bottom, or the side column. */
  const framePadding = (bottomSpace: number) =>
    live.current.wide
      ? { left: SIDE_PANEL + 64, top: 32, right: 48, bottom: 48 }
      : { left: 48, top: live.current.topChrome + 32, right: 48, bottom: bottomSpace };

  /** Fits [points] on screen beside or above the panel; flat, as fitting a tilted view is only a guess. */
  const frame = (points: LatLng[], bottomSpace: number) => {
    const m = mapRef.current;
    if (!m || !points.length) return;
    const b = boundsOf(points);
    const flight = ++cam.current.flight;
    cam.current.flying = true;
    try {
      m.fitBounds([[b.west, b.south], [b.east, b.north]], { padding: framePadding(bottomSpace), absolutePadding: true, bearing: m.getBearing(), pitch: 0, linear: true, duration: 700, maxZoom: 18 } as any);
    } catch {
      // Too small a screen for the padding.
    }
    m.once("moveend", () => {
      if (cam.current.flight === flight) cam.current.flying = false;
    });
  };

  /** Puts [places] on the map as dots and fits the nearby ones on screen. */
  const showOnMap = (places: Place[], bottomSpace = 120) => {
    setMapResults(places);
    setResultsOnMap(true);
    setSelected(null);
    setExpanded(false);
    stopTracking();
    if (!places.length) return;
    // Frame the nearby ones; far-away ones are still in the list.
    const c = mapCenter();
    const near = c ? places.filter((p) => distanceKm(c.lat, c.lon, p.lat, p.lon) < 25) : [];
    const framed = near.length ? near : places;
    if (framed.length === 1) fly({ center: [framed[0].lon, framed[0].lat], zoom: 15 });
    else frame(framed, bottomSpace);
  };

  const showResultsOnMap = () => {
    if (results.length === 1) pickResult(results[0]);
    else if (results.length) showOnMap(results, 380);
  };

  const openList = (l: PlaceList) => {
    setOpenListId(l.id);
    setLastListId(l.id);
    showOnMap(l.places, 360);
  };

  const closeList = () => {
    setOpenListId(null);
    setResultsOnMap(false);
  };

  /** Where the crosshair sits: the middle of the map, or of the part beside the side panel. */
  const crosshairAim = (): LatLng | null => {
    const m = mapRef.current;
    if (!m) return null;
    const w = m.getContainer().clientWidth;
    const side = w >= WIDE ? SIDE_PANEL + 16 : 0;
    const at = m.unproject([side + (w - side) / 2, m.getContainer().clientHeight / 2]);
    return ll(at.lat, at.lng);
  };

  const startMeasuring = (from: Place) => {
    stopTracking();
    setSelected(null);
    setMeasure([ll(from.lat, from.lon)]);
    setAim(crosshairAim());
  };

  const startPickingOnMap = (purpose: PickFor) => {
    stopTracking();
    setPickingOnMap(purpose);
    setAim(crosshairAim());
  };

  const pickPlace = (purpose: PickFor, p: Place) => {
    switch (purpose) {
      case "Stop": setStops((s) => [...s, p]); break;
      case "Home": setShortcuts(Shortcuts.set("Home", p)); break;
      case "Work": setShortcuts(Shortcuts.set("Work", p)); break;
      case "Origin": setDirectionsFrom(p); break;
      case "Destination":
        setDirectionsTo(p);
        setLastDestination(p);
        break;
    }
  };

  /**
   * Places of [kind] in the map data already loaded, within [bounds]. Instant, but only as
   * complete as the tiles: zoomed out they leave out smaller places.
   */
  const kindFromMap = (kind: PlaceKind, bounds: Bounds): Place[] => {
    const m = mapRef.current;
    const source = (m?.getStyle().layers.find((l: any) => l.type === "symbol" && l["source-layer"] === "poi") as any)?.source;
    if (!m || !source) return [];
    const seen = new Set<string>();
    const out: Place[] = [];
    for (const f of m.querySourceFeatures(source, { sourceLayer: "poi" })) {
      const subclass = f.properties?.subclass;
      if (!kind.subclasses.includes(subclass) || f.geometry.type !== "Point") continue;
      const [lon, lat] = f.geometry.coordinates;
      if (!boundsContains(bounds, ll(lat, lon))) continue;
      const name = typeof f.properties?.name === "string" && f.properties.name.trim() ? f.properties.name : null;
      if (!name && kind.needsName) continue;
      // Tiles overlap a little, so the same place can come back more than once.
      const k = `${name}|${Math.round(lat * 1e4)}|${Math.round(lon * 1e4)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ name: name ?? kind.label.replace(/s$/, ""), subtitle: "", lat, lon, type: subclass, key: kind.key });
    }
    return out;
  };

  /** [request]'s answer if it comes within [millis], else null, without keeping the user waiting. */
  const briefly = <T,>(millis: number, request: () => Promise<T>): Promise<T | null> =>
    Promise.race([request().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), millis))]);

  /**
   * Every [kind] of place nearby, for a search like "supermarket" or a quick button. Zoomed in,
   * that's around what's on screen; zoomed out, around the user (or the middle of the map),
   * looking further when there are only a few. Read from the map's street-level tiles, which
   * have every shop and café; OpenStreetMap's Overpass only for kinds they leave out.
   */
  const showKind = async (kind: PlaceKind, chip: Category | null = null) => {
    const m = mapRef.current;
    if (!m) return;
    setExpanded(false);
    const b = m.getBounds();
    const view: Bounds = { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
    const mine = myLocation();
    const zoomedIn = m.getZoom() >= 14;
    const center = zoomedIn ? mapCenter()! : mine ?? mapCenter()!;
    // What's on screen, but never just the block one is zoomed in on.
    const radius = zoomedIn ? Math.min(Math.max(metersBetween(ll(view.north, view.east), ll(view.south, view.west)) / 2, 800), 2500) : 1200;
    setCategoryLoading(chip);
    setKindLoading(kind);
    try {
      let found: Place[];
      try {
        // Look further until there's a fair choice; each step is a few more tiles.
        found = await PoiTiles.near(kind, center, radius);
        for (const further of [2000, 3000]) {
          if (found.length >= 10 || further <= radius) continue;
          found = await PoiTiles.near(kind, center, further);
        }
      } catch {
        // Offline: whatever the map on screen has.
        found = kindFromMap(kind, view);
      }
      if (!found.length) found = (await briefly(12_000, () => Overpass.find(kind, boxAround(center, radius)))) ?? [];
      if (!found.length) {
        toast(`No ${kind.label.toLowerCase()} nearby`);
        return;
      }
      const from = mine ?? center;
      // The search bar shows what was looked for; that isn't a new text search.
      setKindQuery(kind.label);
      setQuery(kind.label);
      const sorted = [...found].sort((a, b2) => metersBetween(from, a) - metersBetween(from, b2));
      setResults(sorted);
      setResultsFor(kind.label);
      showOnMap(sorted, 380);
    } finally {
      setCategoryLoading(null);
      setKindLoading(null);
    }
  };

  /** Frames where one is and the places found on the way, all along it. */
  const showAlongOnMap = (hits: AlongHit[]) => {
    if (!hits.length) return;
    const route = routes[routeIndex];
    const start = progress?.snapped ?? myLocation() ?? route?.points[0];
    stopTracking();
    frame([...(start ? [start] : []), ...hits.map((h) => ll(h.place.lat, h.place.lon))], 420);
  };

  const closeAlong = () => {
    setShowAlong(false);
    setAlongFocus(null);
    // Back to the driving view, which looking around left.
    if (navigating) followMe();
  };

  /**
   * Places of [kind] along the rest of the route: first what the map's tiles have, then
   * everything OpenStreetMap has in a corridor along the way.
   */
  const searchAlong = async (kind: PlaceKind) => {
    const route = routes[routeIndex];
    if (!route) return;
    const traveled = progress?.traveled ?? 0;
    const [length, radius] = AlongRoute.reach(travelMode);
    const path = AlongRoute.path(route, traveled, length);
    live.current.alongKind = kind;
    setAlongKind(kind);
    setAlongHits([]);
    setAlongFocus(null);
    setAlongFailed(false);
    setAlongLoading(true);
    let hits: AlongHit[] = [];
    try {
      await PoiTiles.along(kind, path, radius, (found) => {
        if (live.current.alongKind !== kind) return;
        hits = AlongRoute.rank(route, traveled, found, radius);
        setAlongHits(hits);
      });
      if (!hits.length && live.current.alongKind === kind) {
        // Kinds the map's tiles leave out: ask OpenStreetMap, but not for long. A query can
        // only be so long: every few points of the path will do for it.
        const every = Math.max(Math.ceil(path.length / 120), 1);
        const online = await briefly(15_000, () => Overpass.alongPath(kind, path.filter((_, k) => k % every === 0), radius));
        if (online && live.current.alongKind === kind) {
          hits = AlongRoute.rank(route, traveled, online, radius);
          setAlongHits(hits);
        }
      }
    } catch {
      if (live.current.alongKind === kind && !hits.length) setAlongFailed(true);
    } finally {
      if (live.current.alongKind === kind) {
        setAlongLoading(false);
        showAlongOnMap(hits);
      }
    }
  };

  /** Adds [p] as a stop, in order along the route, which then goes past it. */
  const stopAlong = (p: Place) => {
    const route = routes[routeIndex];
    const at = route?.progress(p.lat, p.lon).traveled;
    let index = stops.length;
    if (route && at != null) {
      const k = stops.findIndex((s) => route.progress(s.lat, s.lon).traveled > at);
      if (k >= 0) index = k;
    }
    setStops([...stops.slice(0, index), p, ...stops.slice(index)]);
    closeAlong();
    toast(`Going via ${p.name}`);
  };

  const startDirections = (p: Place) => {
    setDirectionsFrom(null);
    setStops([]);
    setPassedStops([]);
    setDirectionsTo(p);
    setLastDestination(p);
    setRoutes([]);
    setRouteIndex(0);
    setRouteError(null);
    setRouteRequest((r) => r + 1);
    if (!Location.last) Location.start();
  };

  const onShortcut = (s: Shortcut) => {
    const p = shortcuts[s];
    if (!p) setPicking(s);
    else startDirections(p);
  };

  /** The route being navigated: the chosen one, or the public transport journey. */
  const navRoute = (): Route | null => transitRoute ?? routes[routeIndex] ?? null;

  const stopNavigation = () => {
    setNavigating(false);
    setNavItinerary(null);
    setTransitRoute(null);
    setOverview(false);
    setProgress(null);
    Voice.stop();
    cam.current.targetZoom = null;
    stopTracking();
    fly({ pitch: 0, padding: { top: 0, left: 0, right: 0, bottom: 0 } }, 500);
  };

  /** While navigating: the whole route from here to the destination, north up. Again goes back. */
  const toggleRouteOverview = () => {
    const m = mapRef.current;
    if (!m) return;
    if (overview) {
      if (!beforeOverview) followMe();
      else {
        setOverview(false);
        fly({ ...beforeOverview, padding: { top: 0, left: 0, right: 0, bottom: 0 } });
      }
      return;
    }
    const route = navRoute();
    if (!route) return;
    const c = m.getCenter();
    setBeforeOverview(follow !== "Off" ? null : { center: [c.lng, c.lat], zoom: m.getZoom(), bearing: m.getBearing(), pitch: m.getPitch() });
    stopTracking();
    setOverview(true);
    // What's already behind doesn't need to fit.
    const ahead = progress ? route.remainingFrom(progress.traveled) : route.points;
    const mine = myLocation();
    const b = boundsOf([...ahead, ...(mine ? [mine] : [])]);
    m.fitBounds([[b.west, b.south], [b.east, b.north]], { padding: framePadding(200), absolutePadding: true, bearing: 0, pitch: 0, linear: true, duration: 700 } as any);
  };

  const exitDirections = () => {
    if (navigating) stopNavigation();
    setDirectionsTo(null);
    setDirectionsFrom(null);
    setRoutes([]);
    setItineraries([]);
    setItineraryIndex(null);
    setRouteError(null);
  };

  const loadLaterConnections = async () => {
    const target = directionsTo;
    const page = transitNextPage;
    const from = directionsFrom ? ll(directionsFrom.lat, directionsFrom.lon) : myLocation();
    if (!target || !page || !from) return;
    setRouting(true);
    try {
      const more = await Transitous.plan(from, ll(target.lat, target.lon), tripTime.time, tripTime.arriveBy, page, settings.transitAccess);
      const seen = new Set(itineraries.map((it) => `${it.departure}|${it.arrival}`));
      setItineraries(
        [...itineraries, ...more.itineraries.filter((it) => !seen.has(`${it.departure}|${it.arrival}`))].sort((a, b) =>
          tripTime.arriveBy ? b.departure - a.departure : a.arrival - b.arrival,
        ),
      );
      setTransitNextPage(more.nextPage);
    } catch {
      toast("Couldn't load more connections");
    } finally {
      setRouting(false);
    }
  };

  const showTrip = (ref: TripRef) => {
    setOpenTrip(ref);
    setLastTrip(ref);
  };

  /** Navigates the chosen route, or public transport [itinerary]. */
  const startNavigation = (itinerary: Itinerary | null = null) => {
    // Navigation always goes from where the user is; another starting point was for a look.
    // A journey keeps to its timetable though, so that's followed from wherever it starts.
    if (!itinerary) setDirectionsFrom(null);
    setNavItinerary(itinerary);
    setTransitRoute(itinerary ? itineraryToRoute(itinerary, directionsTo?.name ?? "your destination") : null);
    live.current.navigating = true;
    setNavigating(true);
    setProgress(null);
    Location.start(true);
    followMe();
  };

  const pointNorth = () => {
    const m = mapRef.current;
    if (!m) return;
    if (follow !== "Off") {
      // Keep following, but north up from here; flat too, except in the driving view.
      fly(navigating ? { bearing: 0 } : { bearing: 0, pitch: 0 }, 400);
      setFollow("Following");
      return;
    }
    fly({ bearing: 0, pitch: 0 }, 400);
  };

  live.current = {
    ...live.current, wide, topChrome, navigating, walking, measure, pickingOnMap, showAlong, alongHits, directionsTo, mapResults, savedOnMap,
    areaPinList, routes, routeIndex, transitRoute, selected, follow, settings,
  };

  /** Looks up the address of a place tapped on the map, unless another has been picked since. */
  const withAddress = async (p: Place, replace = false) => {
    try {
      const address = await Geocoder.reverse(p.lat, p.lon);
      if (address && live.current.selected === p) setSelected(replace ? { ...address, lat: p.lat, lon: p.lon } : { ...p, subtitle: subtitleOf(address) });
    } catch {
      // Without an address, then.
    }
  };

  const onMapClick = (lngLat: { lat: number; lng: number }, pt: { x: number; y: number }) => {
    const m = mapRef.current!;
    const s = live.current;
    const tap = ll(lngLat.lat, lngLat.lng);
    const box: [[number, number], [number, number]] = [[pt.x - 16, pt.y - 16], [pt.x + 16, pt.y + 16]];
    const hit = (...layers: string[]) => {
      const present = layers.filter((l) => m.getLayer(l));
      return present.length ? m.queryRenderedFeatures(box, { layers: present })[0] : undefined;
    };
    // A place found along the route: point it out in the list.
    if (s.showAlong) {
      const k = hit(ALONG_LAYER)?.properties?.index;
      if (k != null && s.alongHits[k]) {
        setAlongFocus(s.alongHits[k].place);
        return;
      }
    }
    // Tapping yourself while navigating picks what you drive.
    const fix = Location.last;
    if (s.navigating && !s.walking && fix) {
      const at = m.project([fix.lon, fix.lat]);
      if (Math.hypot(at.x - pt.x, at.y - pt.y) < 40) {
        setShowVehicles(true);
        return;
      }
    }
    // While measuring, a tap adds a point there.
    if (s.measure) {
      setMeasure([...s.measure, tap]);
      return;
    }
    // While choosing a place on the map, a tap brings that spot under the crosshair.
    if (s.pickingOnMap) {
      const aimAt = crosshairAim();
      if (aimAt) {
        const c = m.project([aimAt.lon, aimAt.lat]);
        const center = m.project(m.getCenter());
        const moved = m.unproject([center.x + pt.x - c.x, center.y + pt.y - c.y]);
        fly({ center: moved }, 300);
      }
      return;
    }
    if (!s.directionsTo) {
      // Search results first, then saved places, then pins, then the map's own places.
      const result = hit(RESULTS_LAYER)?.properties?.index;
      if (result != null && s.mapResults[result]) return select(s.mapResults[result], null);
      const saved = hit(SAVED_LAYER)?.properties?.index;
      if (saved != null && s.savedOnMap[saved]) return select(s.savedOnMap[saved], null);
      const pin = hit(PINS_LAYER)?.properties?.index;
      if (pin != null && s.areaPinList[pin]) {
        const p: AreaPin = s.areaPinList[pin];
        select(p.place, null);
        live.current.selected = p.place;
        if (p.overlay !== "WikiArticles") withAddress(p.place);
        return;
      }
      const tilePin = hit(TILE_PINS_LAYER);
      if (tilePin) {
        const o = OVERLAYS.find((o) => inMapTiles(o) && o.pins?.value === tilePin.properties?.subclass);
        const coords = tilePin.geometry.type === "Point" ? tilePin.geometry.coordinates : [tap.lon, tap.lat];
        const p = poiPlace(tilePin, tap) ?? { name: o?.pins?.label ?? "Place", subtitle: "", lat: coords[1], lon: coords[0], type: o?.pins?.value, key: o?.pins?.key };
        select(p, null);
        live.current.selected = p;
        withAddress(p);
        return;
      }
      const poiLayers = m.getStyle().layers.filter((l: any) => l.type === "symbol" && l["source-layer"] === "poi").map((l) => l.id);
      const poi = hit(...poiLayers);
      const p = poi && poiPlace(poi, tap);
      if (p) {
        select(p, null);
        live.current.selected = p;
        // The map knows the name and kind; look up the address.
        if (p.key !== "public_transport") withAddress(p);
        return;
      }
      setSelected(null);
    } else {
      // Tapping an alternative route picks it.
      const k = hit(ALT_ROUTE_LAYER, ALT_ROUTE_DOTS_LAYER)?.properties?.index;
      if (k != null) setRouteIndex(k);
    }
  };

  const onLongPress = (lngLat: { lat: number; lng: number }) => {
    const s = live.current;
    if (s.directionsTo || s.measure || s.pickingOnMap) return;
    const dropped = droppedPin(ll(lngLat.lat, lngLat.lng));
    select(dropped, null);
    live.current.selected = dropped;
    withAddress(dropped, true);
  };

  // Set up the map once. Styles are loaded below, as the settings ask.
  useEffect(() => {
    installProtocols();
    // Open where the map was last left, so there's no world view while waiting for a fix.
    const last = load<{ lat: number; lon: number; zoom: number } | null>("camera", null);
    const m = new MapLibre({
      container: container.current!,
      style: { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": mapColors.surfaceContainer } }] },
      center: last ? [last.lon, last.lat] : [5.3, 52.1],
      zoom: last?.zoom ?? 6.5,
      // Credits live behind our own button, and the compass is our own.
      attributionControl: false,
      maxPitch: 70,
    });
    mapRef.current = m;
    userMarker.current = new UserMarker(m);
    selectedPin.current = new SelectedPin(m);
    m.on("style.load", () => {
      addAppLayers(m, live.current.mapColors);
      setStyleVersion((v) => v + 1);
    });
    m.on("moveend", () => {
      const c = m.getCenter();
      save("camera", { lat: c.lat, lon: c.lng, zoom: m.getZoom() });
      const b = m.getBounds();
      setViewArea([{ south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() }, m.getZoom()]);
    });
    m.on("move", () => {
      setBearing(m.getBearing());
      setTilt(m.getPitch());
      if (live.current.measure || live.current.pickingOnMap) setAim(crosshairAim());
    });
    // Moving the map by hand stops following, and leaves the route overview.
    m.on("dragstart", () => {
      setOverview(false);
      stopTracking();
    });
    m.on("rotatestart", (e: any) => {
      if (e.originalEvent && cam.current.follow === "Compass") setFollow("Following");
    });
    m.on("click", (e) => onMapClick(e.lngLat, e.point));
    m.on("contextmenu", (e) => onLongPress(e.lngLat));
    // A long press on a touch screen drops a pin too.
    let press: { timer: number; x: number; y: number } | null = null;
    m.on("touchstart", (e) => {
      if (e.originalEvent.touches.length !== 1) return;
      const { lngLat, point: p } = e;
      press = { x: p.x, y: p.y, timer: window.setTimeout(() => onLongPress(lngLat), 550) };
    });
    m.on("touchmove", (e) => {
      if (press && Math.hypot(e.point.x - press.x, e.point.y - press.y) > 10) {
        clearTimeout(press.timer);
        press = null;
      }
    });
    const cancel = () => {
      if (press) clearTimeout(press.timer);
      press = null;
    };
    m.on("touchend", cancel);
    m.on("touchcancel", cancel);
    m.on("zoom", () => updateAccuracy());
    // With a mouse: a hand over what can be clicked.
    let hoverQueued = false;
    m.on("mousemove", (e) => {
      if (hoverQueued) return;
      hoverQueued = true;
      requestAnimationFrame(() => {
        hoverQueued = false;
        if (!m.style) return;
        const layers = [RESULTS_LAYER, SAVED_LAYER, PINS_LAYER, TILE_PINS_LAYER, ALONG_LAYER, ALT_ROUTE_LAYER, ALT_ROUTE_DOTS_LAYER, ...m.getStyle().layers.filter((l: any) => l.type === "symbol" && l["source-layer"] === "poi").map((l) => l.id)].filter((id) => m.getLayer(id));
        const p = e.point;
        const over = m.queryRenderedFeatures([[p.x - 6, p.y - 6], [p.x + 6, p.y + 6]], { layers }).length > 0;
        m.getCanvas().style.cursor = over ? "pointer" : "";
      });
    });
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.key !== "/" || target.tagName === "INPUT" || target.isContentEditable) return;
      e.preventDefault();
      setExpanded(true);
    };
    window.addEventListener("keydown", onKey);
    setMap(m);
    return () => {
      window.removeEventListener("keydown", onKey);
      m.remove();
    };
  }, []);

  live.current.mapColors = mapColors;

  // Load the chosen map style, recolored when dark, and again whenever that changes.
  useEffect(() => {
    const m = map;
    if (!m) return;
    let cancelled = false;
    const url = MAP_STYLES[settings.mapStyle].url;
    (async () => {
      let spec: any;
      try {
        spec = darkMap ? await DarkStyle.load(url, palette(mapColors.surface, mapColors.tertiary)) : structuredClone(await DarkStyle.light(url));
      } catch {
        // Their own dark style is only a fallback.
        spec = darkMap ? "https://tiles.openfreemap.org/styles/dark" : MAP_STYLES.Standard.url;
      }
      if (cancelled) return;
      m.setStyle(typeof spec === "string" ? spec : uprightLabels(spec), { diff: false });
    })();
    return () => void (cancelled = true);
  }, [map, settings.mapStyle, darkMap, mapColors]);

  /** The accuracy circle around the dot, in pixels for the current zoom. */
  const updateAccuracy = () => {
    const m = mapRef.current;
    const fix = Location.last;
    if (!m || !m.getSource(ACCURACY_SOURCE)) return;
    const s = live.current;
    if (!fix || (s.navigating && !s.walking)) {
      setData(m, ACCURACY_SOURCE, EMPTY);
      return;
    }
    const metersPerPixel = (156543.03 * Math.cos((fix.lat * Math.PI) / 180)) / Math.pow(2, m.getZoom());
    setData(m, ACCURACY_SOURCE, point(ll(fix.lat, fix.lon), { radius: fix.accuracy / metersPerPixel }));
  };

  // The user's location: shown as it comes, glided to, and followed when asked.
  useEffect(() => {
    const onFix = (fix: Fix) => {
      const c = cam.current;
      const now = performance.now();
      // A new fix: glide there over about the time since the last one.
      c.from = c.to ? currentPosition(now) : ll(fix.lat, fix.lon);
      c.to = ll(fix.lat, fix.lon);
      c.glideLength = c.lastFixAt ? Math.min(Math.max(now - c.lastFixAt, 300), 1500) : 1;
      c.glideStart = now;
      c.lastFixAt = now;
      setHere(fix);
      setLocationDenied(false);
      updateAccuracy();
    };
    const unsubscribe = Location.subscribe(onFix);
    // On first visit, ask for location like a maps app would, then jump to the user.
    const asked = load("asked-location", false);
    Location.granted().then((granted) => {
      if (!granted && asked) return;
      save("asked-location", true);
      Location.start(false, (denied) => denied && setLocationDenied(true));
      let first = true;
      const once = Location.subscribe((fix) => {
        if (!first) return;
        first = false;
        once();
        const m = mapRef.current;
        if (m && !live.current.navigating && !live.current.directionsTo && !live.current.selected) {
          m.jumpTo({ center: [fix.lon, fix.lat], zoom: Math.max(m.getZoom(), FOLLOW_ZOOM) });
          setFollow("Following");
        }
      });
    });
    return unsubscribe;
  }, []);

  const currentPosition = (now: number): LatLng => {
    const c = cam.current;
    if (!c.to || !c.from) return c.to ?? ll(0, 0);
    const t = Math.min(Math.max((now - c.glideStart) / c.glideLength, 0), 1);
    return ll(c.from.lat + (c.to.lat - c.from.lat) * t, c.from.lon + (c.to.lon - c.from.lon) * t);
  };

  // Every frame: the arrow glides between fixes, and the camera follows it.
  useEffect(() => {
    let frame = 0;
    let lastAhead = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const m = mapRef.current;
      const c = cam.current;
      const fix = Location.last;
      if (!m || !fix || !c.to) return;
      const s = live.current;
      let at = currentPosition(now);
      const route: Route | null = s.navigating ? s.transitRoute ?? s.routes[s.routeIndex] ?? null : null;
      let heading: number | null = Compass.heading;
      // While driving, the arrow keeps to the route and faces along it; off it, the GPS course.
      if (route && !s.walking) {
        const p = route.progress(at.lat, at.lon);
        if (p.offRoute < 30) {
          at = p.snapped;
          heading = p.heading;
        } else heading = fix.course ?? c.heading;
        if (now - lastAhead > 100 && !s.transitRoute) {
          lastAhead = now;
          routeAhead.current.draw(m, route, at);
        }
      }
      if (heading != null && c.heading != null && route && !s.walking) {
        // Turning smoothly rather than jumping from one reading to the next.
        heading = (c.heading + (((heading - c.heading + 540) % 360) - 180) * 0.2 + 360) % 360;
      }
      c.heading = heading;
      const model = vehicleModel(s.settings.vehicle);
      userMarker.current?.update(at.lon, at.lat, heading, s.navigating && !s.walking ? (model ? "vehicle" : "arrow") : "dot", model);
      if (c.follow === "Off" || c.flying) return;
      const options: any = { center: [at.lon, at.lat] };
      if (c.follow === "Compass" && Compass.heading != null) options.bearing = Compass.heading;
      else if (s.navigating && !s.walking && heading != null) options.bearing = heading;
      if (c.targetZoom != null) {
        const z = m.getZoom();
        if (Math.abs(c.targetZoom - z) > 0.01) options.zoom = z + (c.targetZoom - z) * 0.03;
      }
      m.jumpTo(options);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  /** The map, once its style is loaded; effects that draw on it wait for this. */
  const styled = styleVersion > 0 ? map : null;
  const BELOW = ALT_ROUTE_LAYER;
  const on = new Set(settings.overlays);
  const label = (id: string) => overlay(id).label;

  // Satellite, labels, 3D buildings and overlays, as picked from the layers button.
  useEffect(() => {
    if (styled) applyLayers(styled, settings, darkMap, BELOW);
  }, [styleVersion, settings.satellite, settings.aerialYear, settings.labels, settings.buildings3d, settings.overlays.join(), darkMap]);

  // What's loading for an overlay that's been turned off no longer counts.
  useEffect(() => {
    const shown = [...settings.overlays.map(label), ...(settings.satellite ? ["Satellite", "Aerial photos"] : []), ...(on.has("Metro") || on.has("Trams") ? ["Metro and trams"] : [])];
    Loading.keepOnly((l) => shown.some((s) => l.includes(s)));
  }, [settings.overlays.join(), settings.satellite]);

  // Rain radar and satellite pictures of the last hours, on one slider, kept up to date while
  // any is on. The pictures load for what's in view, each time only once shown.
  const recentOverlays = settings.overlays.filter((id) => id === "Rain" || Satellite.layer(id));
  const showRain = on.has("Rain");
  useEffect(() => {
    if (!recentOverlays.length) setRecentTimes([]);
    if (!showRain) setRainFrames([]);
    if (!recentOverlays.length) return;
    let stopped = false;
    const refresh = async () => {
      if (showRain) {
        const frames = await Loading.track("Rain radar", () => RainRadar.frames()).catch(() => []);
        if (!stopped && frames.length) setRainFrames(frames);
      }
      if (!stopped) setRecentTimes(RecentTimes.now());
    };
    refresh();
    const timer = setInterval(refresh, RainRadar.REFRESH_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [recentOverlays.length > 0, showRain]);
  const recentTime = recentPicked != null && recentTimes.includes(recentPicked) ? recentPicked : recentTimes[recentTimes.length - 1] ?? null;
  useEffect(() => {
    if (!styled) return;
    if (showRain) showFrames(styled, RAIN_FRAMES, new Map(rainFrames.map((f) => [f.time, f.tiles])), recentTime, 7, 0.65, true, BELOW, "Rain radar");
    for (const id of recentOverlays) if (Satellite.layer(id)) showSatellite(styled, id, label(id), recentTimes, recentTime, BELOW);
  }, [styleVersion, recentTimes, recentTime, rainFrames, recentOverlays.join()]);

  // Forecasts, on one hourly slider: weather worked out here from a grid of points over the
  // view, and air quality pictures drawn by the CAMS chart server.
  const weatherOverlays = settings.overlays.filter((id) => fieldOf(id));
  const camsOverlays = settings.overlays.filter((id) => Cams.layer(id));
  const hourNow = Math.floor(Date.now() / 3_600_000);
  const forecastTimes = useMemo(() => (weatherOverlays.length || camsOverlays.length ? ForecastTimes.now() : []), [weatherOverlays.length > 0 || camsOverlays.length > 0, hourNow]);
  const nowSeconds = Date.now() / 1000;
  const forecastTime =
    forecastPicked != null && forecastTimes.includes(forecastPicked) ? forecastPicked : [...forecastTimes].reverse().find((t) => t <= nowSeconds) ?? null;
  const forecastCache = useRef(new AreaCache<Forecast | null>(0.15));
  useEffect(() => {
    if (!weatherOverlays.length) {
      setForecast(null);
      return;
    }
    if (!viewArea) return;
    const [view, zoom] = viewArea;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const f = await forecastCache.current.get(view, [weatherOverlays, hourNow], zoom, (area) =>
          Loading.track(weatherOverlays.map(label).join(", "), () => OpenMeteo.forecast(weatherOverlays, area)),
        );
        if (!cancelled && f) setForecast(f);
      } catch {
        // Keep what's shown.
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [weatherOverlays.join(), viewArea]);
  useEffect(() => {
    if (!styled || !forecast || forecastTime == null) return;
    const hour = forecast.times.indexOf(forecastTime);
    if (hour < 0) return;
    for (const id of weatherOverlays) {
      if (id === "Wind") showWind(styled, forecast, hour, BELOW);
      else showField(styled, id, forecast, hour, BELOW);
    }
  }, [styleVersion, forecast, forecastTime, weatherOverlays.join()]);
  useEffect(() => {
    if (!styled) return;
    for (const id of camsOverlays) showCams(styled, id, label(id), forecastTimes, forecastTime, BELOW);
  }, [styleVersion, forecastTimes, forecastTime, camsOverlays.join()]);

  // Air quality measured now, at Dutch stations and by people's own sensors.
  const showStations = on.has("AirStations");
  useEffect(() => {
    if (!showStations) {
      setAirStations([]);
      return;
    }
    const refresh = () => Loading.track("Stations", () => Luchtmeetnet.latest()).then(setAirStations).catch(() => {});
    refresh();
    const timer = setInterval(refresh, 15 * 60_000);
    return () => clearInterval(timer);
  }, [showStations]);
  useEffect(() => {
    if (styled && showStations && airStations.length) showReadings(styled, false, airStations, darkMap, SAVED_LAYER);
  }, [styleVersion, airStations, darkMap]);
  const showSensors = on.has("AirSensors");
  useEffect(() => {
    if (!showSensors) {
      setAirSensors(null);
      return;
    }
    // The file has every sensor in the world, so not too often.
    const refresh = () => Loading.track("Sensors", () => SensorCommunity.all()).then(setAirSensors).catch(() => {});
    refresh();
    const timer = setInterval(refresh, 15 * 60_000);
    return () => clearInterval(timer);
  }, [showSensors]);
  useEffect(() => {
    if (!styled || !airSensors || !viewArea || !showSensors) return;
    const [view] = viewArea;
    const dLat = (view.north - view.south) / 2;
    const dLon = (view.east - view.west) / 2;
    const around = { south: Math.max(view.south - dLat, -85), north: Math.min(view.north + dLat, 85), west: view.west - dLon, east: view.east + dLon };
    showReadings(styled, true, SensorCommunity.readings(airSensors, around), darkMap, SAVED_LAYER);
  }, [styleVersion, airSensors, viewArea, darkMap]);

  // Places of the kinds picked from the layers button: from the map's own data where it has
  // them, else looked up for what's in view.
  const pinOverlays = OVERLAYS.filter((o) => isPins(o) && on.has(o.id));
  const pinCache = useRef(new AreaCache<AreaPin[]>());
  useEffect(() => {
    if (styled) showTilePins(styled, pinOverlays, SAVED_LAYER);
  }, [styleVersion, pinOverlays.map((o) => o.id).join()]);
  useEffect(() => {
    if (!styled || !viewArea) return;
    const [view, zoom] = viewArea;
    const lookedUp = pinOverlays.filter((o) => !inMapTiles(o));
    if (!lookedUp.length || zoom < Math.min(PINS_ZOOM, WIKI_ZOOM)) {
      setAreaPinList([]);
      hidePins(styled);
      return;
    }
    let cancelled = false;
    // Wait for the map to settle, rather than look up every stop on the way.
    const timer = setTimeout(async () => {
      try {
        // Only Wikipedia shows between their zooms, so that changes what's to fetch too.
        const pins = await pinCache.current.get(view, [lookedUp.map((o) => o.id), zoom >= PINS_ZOOM], null, (area) => areaPins(lookedUp, area, zoom));
        if (cancelled) return;
        setAreaPinList(pins);
        showPins(styled, pins, SAVED_LAYER);
      } catch {
        // Keep what's shown.
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [styleVersion, pinOverlays.map((o) => o.id).join(), viewArea]);

  // Bus routes in view, as running in the next half hour.
  const showBusLines = on.has("Buses");
  const busCache = useRef(new AreaCache<GeoJSON.FeatureCollection>(0.25));
  useEffect(() => {
    if (!styled || !viewArea) return;
    const [view, zoom] = viewArea;
    if (!showBusLines || zoom < BUS_ZOOM) {
      hideBuses(styled);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const lines = await busCache.current.get(view, Math.floor(Date.now() / 900_000), null, (area) => busRoutes(area, zoom));
        if (!cancelled) showBuses(styled, lines, darkMap, BELOW);
      } catch {
        // Keep what's shown.
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [styleVersion, showBusLines, viewArea, darkMap]);

  // The measured path: placed points, plus a last stretch to the crosshair.
  useEffect(() => {
    if (!styled) return;
    const points = measure ?? [];
    const path = measure && aim ? [...points, aim] : points;
    setData(styled, MEASURE_LINE_SOURCE, collection(path.length >= 2 ? [lineString(path)] : []));
    setData(styled, MEASURE_POINTS_SOURCE, collection(points.map((p) => point(p))));
  }, [styleVersion, measure, aim]);

  // Saved places as dots, unless turned off in the settings.
  useEffect(() => {
    if (styled) setData(styled, SAVED_SOURCE, collection(savedOnMap.map((p, k) => point(p, { index: k }))));
  }, [styleVersion, savedOnMap]);

  // The address under the crosshair while choosing a place on the map, once the map stops.
  useEffect(() => {
    if (!pickingOnMap || !aim) return;
    setAimedPlace(null);
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      const found = await Geocoder.reverse(aim.lat, aim.lon, abort.signal).catch(() => null);
      if (found && !abort.signal.aborted) setAimedPlace({ ...found, lat: aim.lat, lon: aim.lon });
    }, 400);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [pickingOnMap, aim]);

  // The pin on the selected place. Only a change of place moves it, not more details about it.
  const selectedKey = selected ? `${selected.name}|${selected.lat}|${selected.lon}` : null;
  useEffect(() => {
    if (!styled) return;
    if (selected) setLastShownPlace(selected);
    selectedPin.current?.show(selected, accent);
  }, [selectedKey, styleVersion]);

  // Search while typing. Requests aren't cancelled when the next key comes in (Photon often
  // takes a second to answer); the newest answer to arrive wins instead. Each search shows its
  // quick first answer, then the full one.
  useEffect(() => void PlaceKinds.load().catch(() => {}), []);
  const searchIds = useRef({ sent: 0, shown: 0 });
  useEffect(() => {
    const q = query.trim();
    // Showing a kind of place put its name in the bar; that's no new search.
    if (q === kindQuery) return;
    const timer = setTimeout(async () => {
      setKindMatches(q ? PlaceKinds.match(q) : []);
      const ids = searchIds.current;
      const id = ++ids.sent;
      const m = mapRef.current;
      const near = mapCenter();
      const cached = q ? Geocoder.cached(q, near) : [];
      if (cached) {
        ids.shown = id;
        setResults(cached);
        setResultsFor(q);
        setSearching(false);
        setSearchFailed(false);
        return;
      }
      setSearching(true);
      try {
        const found = await Geocoder.search(q, near, m?.getZoom() ?? null, (first) => {
          if (id >= ids.shown) {
            ids.shown = id;
            setResults(first);
            setResultsFor(q);
            setSearchFailed(false);
          }
        });
        if (id === ids.sent) setSearching(false);
        if (id < ids.shown) return;
        ids.shown = id;
        setResults(found);
        setResultsFor(q);
        setSearchFailed(false);
      } catch {
        if (id === ids.sent) {
          setSearching(false);
          setSearchFailed(true);
        }
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [query]);

  // Fetch routes from the user's location to the destination. Only the settings that change the
  // route itself fetch it again.
  const routeOptions = [settings.avoidHighways, settings.avoidTolls, settings.avoidFerries, settings.units, JSON.stringify(settings.transitAccess)].join();
  useEffect(() => {
    const target = directionsTo;
    // The journey being taken stays as it is.
    if (!target || navItinerary) return;
    const abort = new AbortController();
    (async () => {
      setRouting(true);
      setRouteError(null);
      if (!live.current.navigating) {
        setRoutes([]);
        setItineraries([]);
      }
      try {
        let from = directionsFrom ? ll(directionsFrom.lat, directionsFrom.lon) : myLocation();
        for (let waited = 0; !from && waited < 20 && !Location.denied; waited++) {
          await sleep(500, abort.signal);
          from = myLocation();
        }
        if (!from) {
          setRouteError(Location.denied ? "Allow location access to get directions from where you are." : "Couldn't find your location yet.");
          return;
        }
        if (travelMode === "Transit") {
          const plan = await Transitous.plan(from, ll(target.lat, target.lon), tripTime.time, tripTime.arriveBy, null, settings.transitAccess, abort.signal);
          setItineraryIndex(null);
          setItineraries(plan.itineraries);
          setTransitNextPage(plan.nextPage);
        } else {
          // Stops that are already behind (reached while navigating) aren't routed to again.
          const ahead = stops.filter((s) => !passedStops.includes(s));
          const found = await Valhalla.route(from, ahead.map((s) => ll(s.lat, s.lon)), ll(target.lat, target.lon), travelMode, settings, abort.signal);
          setRouteIndex(0);
          setRoutes(found);
        }
      } catch (e) {
        if (isAbort(e)) return;
        setRouteError(e instanceof RouteError ? e.message : "Couldn't reach the routing service. Check your connection.");
      } finally {
        if (!abort.signal.aborted) setRouting(false);
      }
    })();
    return () => abort.abort();
  }, [directionsTo, directionsFrom, travelMode, routeRequest, tripTime, routeOptions, stops]);

  // Draw the routes and, unless navigating, fit them on screen. While navigating, the route
  // being driven is drawn as the user goes, without the part behind them.
  useEffect(() => {
    if (!styled) return;
    const route = routes[routeIndex];
    if (!navigating) {
      routeAhead.current.clear(styled);
      setData(styled, ROUTE_SOURCE, collection(route ? legFeatures(route) : []));
    }
    if (route && route.points.length >= 2 && !navigating) {
      stopTracking();
      frame(route.points, 300);
    }
    // Alternatives only where they go another way: under the chosen route they'd show through its gaps.
    const others = routes
      .map((r, k) => (k === routeIndex ? null : ({
        type: "Feature",
        geometry: { type: "MultiLineString", coordinates: (route ? r.apartFrom(route) : [r.points]).map((line) => line.map((p) => [p.lon, p.lat])) },
        properties: { index: k },
      }) as GeoJSON.Feature))
      .filter((f): f is GeoJSON.Feature => f != null);
    setData(styled, ALT_ROUTE_SOURCE, collection(others));
  }, [routes, routeIndex, styleVersion, navigating]);

  useEffect(() => {
    if (styled) showWalking(styled, walking);
  }, [styleVersion, walking]);

  // Draw the chosen public transport journey (the first one while browsing the list).
  useEffect(() => {
    if (!styled) return;
    const it = itineraries[itineraryIndex ?? 0];
    const legs = it?.legs.filter((l) => l.points.length >= 2) ?? [];
    const feature = (l: (typeof legs)[number]) => lineString(l.points, { color: l.color ?? accent });
    setData(styled, TRANSIT_WALK_SOURCE, collection(legs.filter((l) => l.mode === "WALK").map(feature)));
    setData(styled, TRANSIT_RIDE_SOURCE, collection(legs.filter((l) => l.mode !== "WALK").map(feature)));
    const points = legs.flatMap((l) => l.points);
    if (points.length >= 2 && !navigating) {
      stopTracking();
      frame(points, 360);
    }
  }, [itineraries, itineraryIndex, styleVersion]);

  // Search results as pins on the map; labels go to the best results first when they'd overlap.
  useEffect(() => {
    if (!styled) return;
    if (!resultsOnMap) {
      setData(styled, RESULTS_SOURCE, EMPTY);
      return;
    }
    const order = new Map(ResultRanking.recommended(mapResults, myLocation() ?? mapCenter()).map((p, k) => [p, k]));
    setData(styled, RESULTS_SOURCE, collection(mapResults.map((p, k) => point(p, { index: k, order: order.get(p) ?? k, name: p.name }))));
  }, [resultsOnMap, mapResults, styleVersion]);

  // Places found along the route, while that search is open.
  useEffect(() => {
    if (!styled) return;
    setData(
      styled,
      ALONG_SOURCE,
      collection(showAlong ? alongHits.map((h, k) => point(h.place, { index: k, order: h.place === alongFocus ? -1 : k, name: h.place.name, focus: h.place === alongFocus })) : []),
    );
  }, [showAlong, alongHits, alongFocus, styleVersion]);

  /** Runs [task] now and every [ms] while the page is visible, and right away when it's shown again. */
  const repeatWhileVisible = (task: () => void, ms: number) => {
    task();
    const timer = setInterval(() => document.visibilityState === "visible" && task(), ms);
    const onVisible = () => document.visibilityState === "visible" && task();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  };

  // The open trip's stops and times, refreshed for live delays while it's shown.
  useEffect(() => {
    setTrip(null);
    setTripError(null);
    if (!openTrip) return;
    let first = true;
    let current: Trip | null = null;
    return repeatWhileVisible(async () => {
      try {
        const loaded = await Transitous.trip(openTrip.tripId);
        current = loaded;
        setTrip(loaded);
        setTripError(null);
        if (first) {
          first = false;
          const points = loaded.points.length ? loaded.points : loaded.stops.map((s) => ll(s.lat, s.lon));
          if (points.length >= 2) {
            stopTracking();
            frame(points, 440);
          }
        }
      } catch {
        // Keep showing the last times if a refresh fails.
        if (!current) setTripError("Couldn't load this trip.");
      }
    }, 30_000);
  }, [openTrip, tripRequest]);

  // Move the vehicle along as time passes between refreshes.
  useEffect(() => (openTrip ? repeatWhileVisible(() => setTripNow(Date.now()), 10_000) : undefined), [openTrip]);

  // Draw the open trip: its line, its stops and where the vehicle should be now.
  useEffect(() => {
    if (!styled) return;
    const color = trip?.color ?? accent;
    const points = trip ? (trip.points.length ? trip.points : trip.stops.map((s) => ll(s.lat, s.lon))) : [];
    setData(styled, TRIP_LINE_SOURCE, collection(points.length >= 2 ? [lineString(points, { color })] : []));
    setData(styled, TRIP_STOPS_SOURCE, collection((trip?.stops ?? []).map((s) => point(ll(s.lat, s.lon), { color }))));
    const at = trip?.locate(trip.position(tripNow));
    setData(styled, TRIP_VEHICLE_SOURCE, collection(at ? [point(at, { color })] : []));
  }, [trip, tripNow, styleVersion]);

  // Opening hours, phone and website, plus a Wikipedia summary for sights and landmarks.
  useEffect(() => {
    setDetails(null);
    setWiki(null);
    setDetailsLoading(false);
    const p = selected;
    if (!p || p.key === "building" || p.name === "Dropped pin") return;
    const abort = new AbortController();
    (async () => {
      setDetailsLoading(true);
      // Nominatim is quick; Overpass has the same data but is often too busy to answer in time.
      let found: PlaceDetails | null = null;
      try {
        found = await Nominatim.details(p, abort.signal);
      } catch (e) {
        if (isAbort(e)) return;
        found = await Overpass.details(p, abort.signal).catch(() => null);
      }
      if (abort.signal.aborted) return;
      setDetails(found && (found.openingHours || found.phone || found.website) ? found : null);
      // OpenStreetMap's link to the article finds it in any language; without one, look for an
      // article nearby with the place's name.
      let summary: WikiSummary | null = null;
      if (found && (found.wikipedia || found.wikidata)) summary = await Wikipedia.forTags(found.wikipedia, found.wikidata, abort.signal).catch(() => null);
      if (!summary) summary = await Wikipedia.nearby(p, abort.signal).catch(() => null);
      if (abort.signal.aborted) return;
      setWiki(summary);
      setDetailsLoading(false);
    })();
    return () => abort.abort();
  }, [selected?.name, selected?.lat, selected?.lon]);

  // Next departures from saved stops, while the search panel shows them.
  useEffect(() => {
    if (!expanded || !savedStops.length) return;
    return repeatWhileVisible(async () => {
      for (const stop of savedStops.slice(0, 4)) {
        const found = await Transitous.departures(stop.lat, stop.lon, departureRadius(stop)!, 6).catch(() => null);
        setSavedStopDepartures((all) => new Map(all).set(stop.name, found ?? all.get(stop.name) ?? []));
      }
    }, 30_000);
  }, [expanded, savedStops]);

  // Live departures for stops and stations, refreshed while the card is open.
  useEffect(() => {
    setDepartures(null);
    const radius = selected ? departureRadius(selected) : null;
    if (!selected || radius == null) return;
    const p = selected;
    return repeatWhileVisible(async () => {
      setDeparturesLoading(true);
      try {
        setDepartures(await Transitous.departures(p.lat, p.lon, radius));
      } catch {
        // Keep showing the last list if a refresh fails.
      } finally {
        setDeparturesLoading(false);
      }
    }, 30_000);
  }, [selected]);

  // Locations the app was opened with: ?q=, a geo: link (?geo=, from the browser's protocol
  // handler), or a shared map link (?url=).
  useEffect(() => {
    if (!map) return;
    const params = new URLSearchParams(location.search);
    const raw = params.get("geo") ?? params.get("url") ?? params.get("text") ?? params.get("link");
    const q = params.get("q");
    if (raw || q) history.replaceState(null, "", location.pathname);
    const link = raw ? parseMapLink(raw) ?? (raw.match(/https?:\/\/\S+/) ? parseMapLink(raw.match(/https?:\/\/\S+/)![0]) : null) : q ? { kind: "Search" as const, query: q } : null;
    if (!link) {
      if (raw) toast("Couldn't find a location in that link");
      return;
    }
    if (link.kind === "Search") {
      setQuery(link.query);
      setExpanded(true);
      return;
    }
    const p: Place = { name: link.label ?? "Dropped pin", subtitle: formatCoordinates(link.lat, link.lon), lat: link.lat, lon: link.lon };
    select(p, link.zoom ?? 16);
    live.current.selected = p;
    if (!link.label) withAddress(p, true);
  }, [map]);

  // Offer to open geo: links from other sites here.
  useEffect(() => {
    try {
      navigator.registerProtocolHandler?.("geo", `${location.origin}${location.pathname}?geo=%s`);
    } catch {
      // Not offered by this browser, or not from here.
    }
  }, []);

  // Follow progress along the route while navigating, and reroute when the user leaves it.
  useEffect(() => {
    if (!navigating) return;
    const route = navRoute();
    if (!route) return;
    const transit = transitRoute != null;
    let offRouteTicks = 0;
    let speed = 0;
    let nextAnnouncement = 0;
    let lastRerouteAt = 0;
    let passed = passedStops;
    const timer = setInterval(() => {
      const fix = Location.last;
      if (!fix) return;
      const p = route.progress(fix.lat, fix.lon);
      setProgress(p);
      // Say what's due by now. Several can fall due at once (after a GPS gap, or a reroute that
      // starts mid-instruction); only the latest still makes sense then.
      let due: string | null = null;
      while (nextAnnouncement < route.announcements.length && route.announcements[nextAnnouncement].at <= p.traveled) {
        const a = route.announcements[nextAnnouncement++];
        if (p.traveled - a.at < 150) due = a.text;
      }
      if (due && live.current.settings.voiceGuidance) Voice.say(due);
      const reached = stops.find((s) => !passed.includes(s) && distanceKm(fix.lat, fix.lon, s.lat, s.lon) < 0.05);
      if (reached) {
        passed = [...passed, reached];
        setPassedStops(passed);
      }
      // Smoothed, so one odd GPS reading doesn't make the map jump.
      if (fix.speed != null) speed += (fix.speed - speed) * 0.3;
      if (!walking && cam.current.follow === "Following") cam.current.targetZoom = drivingZoom(speed, p);
      const off = p.offRoute > 50 && fix.accuracy < 50 && !p.arrived;
      offRouteTicks = off ? offRouteTicks + 1 : 0;
      const now = Date.now();
      // A journey isn't rerouted: its rides go where they go, whatever the user does.
      if (!transit && offRouteTicks >= 3 && now - lastRerouteAt > 15_000) {
        lastRerouteAt = now;
        setRouteRequest((r) => r + 1);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [navigating, routes, routeIndex, transitRoute]);

  // Speed limits for the route being driven, looked up once it's chosen.
  useEffect(() => {
    setSpeedLimits(null);
    const route = routes[routeIndex];
    if (!navigating || travelMode !== "Car" || !route) return;
    const abort = new AbortController();
    Valhalla.speedLimits(route, abort.signal).then(setSpeedLimits).catch(() => {});
    return () => abort.abort();
  }, [navigating, routes, routeIndex]);

  // Keep the screen on while navigating, and the GPS at its most precise.
  useEffect(() => {
    WakeLock.set(navigating);
    if (Location.watch != null || navigating) Location.start(navigating);
    updateAccuracy();
  }, [navigating]);

  // Back closes what's open, the way Android's back gesture does.
  const backOpen = !expanded && (showAlong || pickingOnMap != null || measure != null || openTrip != null || navigating || directionsTo != null || selected != null || openListId != null || resultsOnMap);
  useBack(backOpen, () => {
    const s = live.current.back;
    if (s.showAlong) closeAlong();
    else if (s.pickingOnMap) setPickingOnMap(null);
    else if (s.measure) setMeasure(null);
    else if (s.openTrip) setOpenTrip(null);
    else if (s.navigating) stopNavigation();
    else if (s.directionsTo) exitDirections();
    else if (s.selected) setSelected(null);
    else if (s.openListId) closeList();
    else setResultsOnMap(false);
  });
  live.current.back = { showAlong, pickingOnMap, measure, openTrip, navigating, directionsTo, selected, openListId };
  useBack(expanded, () => setExpanded(false));

  const compassVisible = Math.min(((bearing % 360) + 360) % 360, 360 - (((bearing % 360) + 360) % 360)) > 0.5 || tilt > 0.5;
  // What's left for lists in panels once the top bar and the panel's own header and buttons
  // are taken off; in the side column the panel only shares the height with the top bar.
  const listMax = Math.min(Math.max(screen.height - topChrome - (wide ? 220 : 330), 120), 380);
  // Sheets reach up to just under the search bar.
  const sheetMax = Math.max(screen.height - topChrome - (wide ? 24 : 8), 200);
  const here = here_(hereFix);
  const following = follow !== "Off";
  const limit = progress && speedLimits ? speedLimits.at(progress.segment) : null;

  const panel: Panel =
    pickingOnMap ? "PickOnMap"
    : showAlong && directionsTo && travelMode !== "Transit" ? "Along"
    : directionsTo && navigating ? "Navigation"
    : measure ? "Measure"
    : openTrip ? "Trip"
    : directionsTo ? "Route"
    : selected ? "Place"
    : openListId ? "List"
    : resultsOnMap && mapResults.length > 1 ? "Results"
    : "None";
  const destination = directionsTo ?? lastDestination;
  const place = selected ?? lastShownPlace;
  const openListObj = lists.find((l) => l.id === (openListId ?? lastListId));

  const mapButtons =
    navigating && directionsTo ? (
      // Like a car navigation app: see the whole route, then jump back to the driving view.
      <div class="map-buttons full">
        <div class="col gap-12" style={{ alignItems: "flex-start" }}>
          <div class="row gap-8">
            {limit != null && <SpeedLimitSign kmh={limit} />}
            {hereFix?.speed != null && !walking && <Speedometer metersPerSecond={hereFix.speed} limitKmh={limit} />}
          </div>
          {!following && (
            <button type="button" class="fab extended state" onClick={followMe}>
              <Icon path={i("navigation-fill")} />
              Re-center
            </button>
          )}
        </div>
        <span class="spacer" />
        <button type="button" class={`fab state ${overview ? "on" : ""}`} onClick={toggleRouteOverview} aria-label="Route overview" title="Route overview">
          <Icon path={i("route-fill")} />
        </button>
      </div>
    ) : (
      <div class="map-buttons col gap-12" style={{ alignItems: "flex-end" }}>
        {desktop && (
          <div class="zoom-buttons">
            <button type="button" class="state" onClick={() => mapRef.current?.zoomIn()} aria-label="Zoom in" title="Zoom in">
              <Icon path={i("add")} />
            </button>
            <button type="button" class="state" onClick={() => mapRef.current?.zoomOut()} aria-label="Zoom out" title="Zoom out">
              <Icon path={i("remove")} />
            </button>
          </div>
        )}
        <button type="button" class={`fab state ${following ? "on" : ""}`} onClick={onLocateClick} aria-label="My location" title="My location">
          <Icon path={follow === "Off" ? i("location_searching") : follow === "Compass" ? i("explore-fill") : i("my_location-fill")} />
        </button>
      </div>
    );

  const panelContent = (() => {
    switch (panel) {
      case "PickOnMap":
        return (
          <PickOnMapPanel
            title={pickTitle(pickingOnMap ?? lastPickingOnMap)}
            place={aimedPlace}
            aim={aim}
            onDone={() => {
              if (pickingOnMap && aim) {
                const purpose = pickingOnMap;
                setPickingOnMap(null);
                pickPlace(purpose, aimedPlace ?? droppedPin(aim));
              }
            }}
            onClose={() => setPickingOnMap(null)}
          />
        );
      case "Measure":
        return (
          <MeasurePanel
            points={measure ?? lastMeasure}
            aim={aim}
            onAdd={() => aim && setMeasure([...(measure ?? []), aim])}
            onUndo={() => setMeasure(measure && measure.length > 1 ? measure.slice(0, -1) : measure)}
            onClose={() => setMeasure(null)}
          />
        );
      case "Trip":
        return openTrip ?? lastTrip ? (
          <TripPanel tripRef={(openTrip ?? lastTrip)!} trip={trip} now={tripNow} error={tripError} onBack={() => setOpenTrip(null)} onRetry={() => setTripRequest((r) => r + 1)} />
        ) : null;
      case "Navigation":
        return (
          <NavigationPanel
            route={navRoute()}
            arrival={navItinerary?.arrival ?? null}
            progress={progress}
            muted={!settings.voiceGuidance}
            onToggleMute={() => {
              if (settings.voiceGuidance) Voice.stop();
              onSettingsChange({ ...settings, voiceGuidance: !settings.voiceGuidance });
            }}
            onEnd={stopNavigation}
            onSearchAlong={navItinerary ? null : () => setShowAlong(true)}
          />
        );
      case "Along":
        return (
          <AlongRoutePanel mode={travelMode} kind={alongKind} hits={alongHits} loading={alongLoading} failed={alongFailed} focus={alongFocus} onSearch={searchAlong} onPick={stopAlong} onClose={closeAlong} />
        );
      case "Route":
        if (!destination) return null;
        return travelMode === "Transit" ? (
          <TransitPanel
            itineraries={itineraries}
            selected={itineraryIndex}
            onSelect={setItineraryIndex}
            tripTime={tripTime}
            onTripTimeChange={setTripTime}
            loading={routing}
            error={routeError}
            onRetry={() => setRouteRequest((r) => r + 1)}
            onLater={transitNextPage ? loadLaterConnections : null}
            onOpenTrip={(leg) => {
              const ref = legTripRef(leg);
              if (ref) showTrip(ref);
            }}
            access={settings.transitAccess}
            onAccessChange={(transitAccess) => onSettingsChange({ ...settings, transitAccess })}
            onStart={startNavigation}
          />
        ) : (
          <RoutePanel
            routes={routes}
            selectedIndex={routeIndex}
            onSelect={setRouteIndex}
            loading={routing}
            error={routeError}
            onRetry={() => setRouteRequest((r) => r + 1)}
            onStart={() => startNavigation()}
            onOpenElsewhere={() => openPlaceElsewhere(destination)}
            onSearchAlong={() => setShowAlong(true)}
          />
        );
      case "List":
        return openListObj ? (
          <PlaceListPanel
            list={openListObj}
            here={here}
            onSelect={(p) => select(p)}
            onRemove={(p) => {
              setLists(SavedPlaces.remove(openListObj.id, p));
              setMapResults(mapResults.filter((it) => !isSameAs(it, p)));
            }}
            onRename={(name) => setLists(SavedPlaces.rename(openListObj.id, name))}
            onDelete={() => {
              closeList();
              setLists(SavedPlaces.delete(openListObj.id));
            }}
            onClose={closeList}
          />
        ) : null;
      case "Results":
        return (
          <ResultsPanel title={resultsFor || "Results"} places={mapResults} here={here} from={here ?? mapCenter()} onSelect={(p) => select(p, null)} onClose={() => setResultsOnMap(false)} maxHeight={sheetMax} wide={wide} />
        );
      case "Place":
        return place ? (
          <PlaceCard
            place={place}
            saved={containing(lists, place).length > 0}
            details={details}
            wiki={wiki}
            loading={detailsLoading}
            onSave={() => setSavingPlace(place)}
            onShare={() => sharePlace(place)}
            onMeasure={() => startMeasuring(place)}
            onDirections={() => startDirections(place)}
            onOpenElsewhere={() => openPlaceElsewhere(place)}
            onClose={() => setSelected(null)}
            // From the bottom edge on phones, like the other sheets; in the side column, a card.
            sheet={!wide}
            maxHeight={sheetMax}
            departures={
              departureRadius(place) != null ? (
                <DepartureBoard
                  departures={departures}
                  loading={departuresLoading}
                  onOpenTrip={(d) => {
                    const ref = departureTripRef(d);
                    if (ref) showTrip(ref);
                  }}
                />
              ) : null
            }
          />
        ) : null;
      default:
        return null;
    }
  })();

  const showForecast = forecastTimes.length > 0 && forecastTime != null;
  const loadingShown = Object.keys(loading).length > 0;
  const q = query.trim();
  const showChips = !expanded && !selected && !openListId && settings.quickButtons.length > 0;

  return (
    <div ref={rootRef} class={`${wide ? "wide" : ""} ${desktop ? "desktop" : ""}`} style={{ position: "absolute", inset: 0, "--list-max": `${listMax}px` } as any}>
      <div ref={container} class="map" />
      {(measure || pickingOnMap) && (
        // Aim with the map; the crosshair stays put.
        <div class="crosshair">
          <Icon path={i("add")} size={36} />
        </div>
      )}

      {(recentTimes.length > 0 || showForecast || loadingShown) && !selected && !directionsTo && !navigating && !measure && !pickingOnMap && (
        <div class="bottom-left-stack">
          {loadingShown && <LoadingPill loading={loading} />}
          {showForecast && (
            <TimeSlider
              times={forecastTimes}
              index={forecastTimes.indexOf(forecastTime!)}
              onIndex={(k) => setForecastPicked(forecastTimes[k])}
              withDay
              legends={forecast ? weatherOverlays.flatMap((id) => {
                const spec = fieldOf(id)!;
                const scale = forecast.scale(spec);
                return scale ? [[spec.label, scale] as [string, typeof scale]] : [];
              }) : []}
            />
          )}
          {recentTimes.length > 0 && recentTime != null && (
            <TimeSlider times={recentTimes} index={recentTimes.indexOf(recentTime)} onIndex={(k) => setRecentPicked(recentTimes[k])} withDay={false} />
          )}
        </div>
      )}

      <CreditsButton onClick={() => setShowCredits(true)} />

      {/* The layers button, with the compass under it when the map is turned or tilted. */}
      <div class="right-buttons" style={{ top: `calc(env(safe-area-inset-top) + ${topChrome + 12}px)` }}>
        {!navigating && (
          <button type="button" class="fab small state" onClick={() => setShowLayers(true)} aria-label="Layers" title="Layers">
            <Icon path={i("layers")} />
          </button>
        )}
        {compassVisible && <CompassButton bearing={bearing} onClick={pointNorth} />}
      </div>

      {wide ? (
        <>
          {/* Side by side: the panel in a column on the left, the buttons over the map beside it. */}
          <div class="bottom-area">{mapButtons}</div>
          <div class="side-column" style={desktop ? { top: `calc(env(safe-area-inset-top) + ${topChrome + 16}px)`, maxHeight: `${sheetMax - 8}px` } : { maxHeight: `${sheetMax}px` }}>
            {panelContent}
          </div>
        </>
      ) : (
        <div class="bottom-area">
          {mapButtons}
          {/* Sheets from the bottom edge go over the buttons' column. */}
          {panel !== "Place" && panel !== "Results" ? panelContent : null}
        </div>
      )}
      {!wide && (panel === "Place" || panel === "Results") && panelContent}

      <div class="top-bar" ref={topRef}>
        {directionsTo && navigating ? (
          <NavigationBanner route={navRoute()} progress={progress} destination={directionsTo} rerouting={routing} />
        ) : directionsTo ? (
          <DirectionsHeader
            origin={directionsFrom}
            destination={directionsTo}
            onChangeOrigin={() => setPicking("Origin")}
            onChangeDestination={() => setPicking("Destination")}
            onSwap={() => {
              const mine = myLocation();
              // From the user's location, the swap needs to know where that is.
              if (directionsFrom || mine) {
                const newTo = directionsFrom ?? { name: "Your location", subtitle: "", lat: mine!.lat, lon: mine!.lon, key: MY_LOCATION_KEY };
                setDirectionsFrom(directionsTo.key === MY_LOCATION_KEY ? null : directionsTo);
                setDirectionsTo(newTo);
                setStops([...stops].reverse());
              }
            }}
            mode={travelMode}
            onModeChange={setTravelMode}
            onBack={exitDirections}
            stops={stops}
            onAddStop={() => setPicking("Stop")}
            onRemoveStop={(s) => setStops(stops.filter((it) => it !== s))}
            accent={accent}
          />
        ) : (
          <>
            <div class="search-bar" role="search">
              <Icon path={i("search")} />
              <input
                value={query}
                placeholder="Search here"
                aria-label="Search here"
                enterkeyhint="search"
                onFocus={() => setExpanded(true)}
                onInput={(e) => {
                  setQuery(e.currentTarget.value);
                  setKindQuery(null);
                  setResultsOnMap(false);
                  setExpanded(true);
                }}
              />
              {query ? (
                <IconButton icon={i("close")} label="Clear" onClick={() => { setQuery(""); setResultsOnMap(false); setSelected(null); }} />
              ) : (
                <IconButton icon={i("settings")} label="Settings" onClick={() => setShowSettings(true)} />
              )}
            </div>
            {showChips && (
              <QuickChips buttons={settings.quickButtons} shortcuts={shortcuts} loading={categoryLoading} onShortcut={onShortcut} onCategory={(c) => showKind(c.kind, c)} />
            )}
          </>
        )}
      </div>

      {expanded && !directionsTo && (
        <SearchView
          query={query}
          onQuery={(v) => {
            setQuery(v);
            setKindQuery(null);
            setResultsOnMap(false);
          }}
          onBack={() => setExpanded(false)}
          onSubmit={() => {
            // "supermarket": all of them nearby, not places called that.
            const kind = kindMatches[0] && kindMatches[0][1] >= SURE ? kindMatches[0][0] : null;
            if (kind && q !== kindQuery) showKind(kind);
            else showResultsOnMap();
          }}
          onClear={() => { setQuery(""); setResultsOnMap(false); setSelected(null); }}
          onSettings={() => setShowSettings(true)}
          searching={searching && q !== ""}
        >
          {q === "" ? (
            <>
              {savedStops.length > 0 && (
                <>
                  <div class="title-small variant" style={{ padding: "8px 16px 0" }}>Your stops</div>
                  {savedStops.slice(0, 4).map((stop) => (
                    <SavedStopDepartures
                      stop={stop}
                      departures={savedStopDepartures.get(stop.name)}
                      onOpenTrip={(d) => {
                        const ref = departureTripRef(d);
                        if (ref) {
                          setExpanded(false);
                          showTrip(ref);
                        }
                      }}
                    />
                  ))}
                </>
              )}
              <SavedListsSection lists={lists} onOpen={openList} />
              {recents.length > 0 && <RecentsSection recents={recents} here={here} onPick={pickResult} onClear={() => { RecentPlaces.clear(); setRecents([]); }} />}
            </>
          ) : searchFailed && !results.length && !kindMatches.length ? (
            <SearchHint text="Couldn't reach the search service. Check your connection." />
          ) : !results.length && resultsFor === q && !searching && !kindMatches.length ? (
            <SearchHint text={`No results for "${q}"`} />
          ) : (
            <>
              {/* Kinds of places first: "Supermarket · nearby" shows them all. */}
              {q !== kindQuery && kindMatches.map(([kind]) => <KindRow kind={kind} loading={kindLoading === kind} onClick={() => showKind(kind)} />)}
              {results.length > 1 && (
                <div style={{ padding: "4px 16px" }}>
                  <Chip icon={i("map")} onClick={showResultsOnMap}>Show all on map</Chip>
                </div>
              )}
              {results.map((p) => <PlaceRow place={p} from={here} onClick={() => pickResult(p)} />)}
            </>
          )}
        </SearchView>
      )}

      {showCredits && <CreditsSheet onDismiss={() => setShowCredits(false)} />}
      {showSettings && (
        <SettingsSheet
          settings={settings}
          onChange={onSettingsChange}
          onClearHistory={recents.length ? () => { RecentPlaces.clear(); setRecents([]); } : null}
          shortcuts={shortcuts}
          onSetShortcut={(s) => setPicking(s)}
          onClearShortcut={(s) => setShortcuts(Shortcuts.set(s, null))}
          onExport={() => download("saved-places.geojson", SavedPlaces.export(lists))}
          onImport={() => {
            const input = document.createElement("input");
            input.type = "file";
            input.accept = ".geojson,.json,application/geo+json,application/json";
            input.onchange = async () => {
              const file = input.files?.[0];
              if (!file) return;
              try {
                const [updated, added] = SavedPlaces.import(await file.text());
                setLists(updated);
                toast(added === 1 ? "Added 1 place" : `Added ${added} places`);
              } catch {
                toast("Couldn't read that file");
              }
            };
            input.click();
          }}
          onDismiss={() => setShowSettings(false)}
        />
      )}
      {picking && (
        <PlacePicker
          title={pickTitle(picking)}
          near={here}
          suggestions={dedupe([...Object.values(shortcuts).filter((p): p is Place => !!p), ...lists.flatMap((l) => l.places), ...recents])}
          onPick={(p) => {
            const purpose = picking;
            setPicking(null);
            pickPlace(purpose, p);
          }}
          onDismiss={() => setPicking(null)}
          onChooseOnMap={picking === "Stop" || picking === "Origin" || picking === "Destination" ? () => { const purpose = picking; setPicking(null); startPickingOnMap(purpose); } : null}
          onPickMyLocation={
            picking === "Origin" ? () => { setPicking(null); setDirectionsFrom(null); }
            : picking === "Destination" && here ? () => { setPicking(null); setDirectionsTo({ name: "Your location", subtitle: "", lat: here.lat, lon: here.lon, key: MY_LOCATION_KEY }); }
            : null
          }
        />
      )}
      {savingPlace && (
        <SaveToListSheet
          place={savingPlace}
          lists={lists}
          onToggle={(l) => setLists(SavedPlaces.toggle(l.id, savingPlace))}
          onCreate={(name) => setLists(SavedPlaces.create(name, savingPlace))}
          onDismiss={() => setSavingPlace(null)}
        />
      )}
      {showVehicles && <VehicleSheet selected={settings.vehicle} onSelect={(vehicle) => onSettingsChange({ ...settings, vehicle })} onDismiss={() => setShowVehicles(false)} />}
      {showLayers && (
        <LayersSheet
          settings={settings}
          onChange={onSettingsChange}
          onDismiss={() => setShowLayers(false)}
          dark={darkMap}
          previewKey={darkMap ? `dark-${mapColors.surface}-${mapColors.tertiary}` : "light"}
          previewStyle={async (style: MapStyle | null) => {
            if (style == null) return SATELLITE_PREVIEW_STYLE;
            const url = MAP_STYLES[style].url;
            // Dark, or nothing: a light picture would look wrong, and be kept.
            return withoutLabels(darkMap ? await DarkStyle.load(url, palette(mapColors.surface, mapColors.tertiary)) : structuredClone(await DarkStyle.light(url)));
          }}
        />
      )}
    </div>
  );
}

const here_ = (fix: Fix | null): LatLng | null => (fix ? ll(fix.lat, fix.lon) : null);

function dedupe(places: Place[]): Place[] {
  const seen = new Set<string>();
  return places.filter((p) => {
    const k = `${p.name}|${p.lat}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
}

/** The search bar opened up: the full screen on phones, a big card on wide screens. */
function SearchView({ query, onQuery, onBack, onSubmit, onClear, onSettings, searching, children }: {
  query: string;
  onQuery: (q: string) => void;
  onBack: () => void;
  onSubmit: () => void;
  onClear: () => void;
  onSettings: () => void;
  searching: boolean;
  children: preact.ComponentChildren;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  return (
    <div class="search-view" role="dialog" aria-label="Search">
      <div class="search-bar">
        <IconButton icon={i("arrow_back")} label="Back" onClick={onBack} />
        <input
          ref={input}
          value={query}
          placeholder="Search here"
          aria-label="Search here"
          enterkeyhint="search"
          onInput={(e) => onQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              input.current?.blur();
              onSubmit();
            }
          }}
        />
        {query ? <IconButton icon={i("close")} label="Clear" onClick={onClear} /> : <IconButton icon={i("settings")} label="Settings" onClick={onSettings} />}
      </div>
      {/* Reserve the bar's height so results don't jump when it appears. */}
      {searching ? <div class="progress" /> : <div class="progress-space" />}
      <div class="vscroll grow">{children}</div>
    </div>
  );
}

