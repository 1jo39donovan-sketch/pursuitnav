import type { LngLat } from "@maplibre/maplibre-react-native";
import { useNetworkState } from "expo-network";
import { router, Tabs, useIsFocused, useLocalSearchParams } from "expo-router";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  planRequests,
  NoAnswerRouteError,
  NoSignalRouteError,
  ServerDownRouteError,
  restrictionPoints,
  RouteError,
  withoutPolice,
  type PoliceRoute,
  type Route,
} from "../../api/routes";
import { AddPlaceForm } from "../../components/AddPlaceForm";
import { GpsStatus } from "../../components/GpsStatus";
import { LiveMap } from "../../components/LiveMap";
import { outsideArea, ROUTE_ALT, type MapRoute, type MarkerProperties } from "../../components/mapShared";
import { badgeKey } from "../../components/mapServices";
import { MarkerCard } from "../../components/MarkerCard";
import { PlacesControl } from "../../components/PlacesControl";
import { RoutePanel, type PlanState } from "../../components/RoutePanel";
import { SearchResultsList } from "../../components/SearchResultsList";
import { DoorNumber, ZoomInToAdd } from "../../components/DoorNumber";
import { useAddedDoors } from "../../doors/addedDoors";
import { doorOn, type TappedBuilding } from "../../doors/doors";
import { WhereAmI } from "../../components/WhereAmI";
import { whereStaysOpen } from "../../components/wherePanel";
import { boroughAt } from "../../area/area";
import { API_URL, DEMO_MODE } from "../../config";
import { useLog } from "../../log/LogProvider";
import { formatDistance } from "../../format";
import { distanceM } from "../../geo";
import { routeOrigin, useLocation } from "../../location/LocationProvider";
import { APP_VERSION, PLATFORM, recorder } from "../../fieldtest/instance";
import { NO_ANSWER_ROUTE_START, NO_SIGNAL_ROUTE_START, SERVER_DOWN_ROUTE_START } from "../../navigation/connectivity";
import { PREFETCH_PAUSE_MS, prefetchKey, prefetchTarget, usable, type Prefetch } from "../../navigation/prefetch";
import { rerouteFailure } from "../../navigation/reroute";
import { useNavigation } from "../../navigation/NavigationProvider";
import { planIsStale } from "../../navigation/routeChoice";
import type { SearchResult } from "../../search/engine";
import { destinationNote } from "../../search/destinationNote";
import { jobSearches, looksLikeJob } from "../../search/jobText";
import { SendToTeam } from "../../components/SendToTeam";
import { TeamMessageCard } from "../../components/TeamMessageCard";
import type { MessagePlace } from "../../team/messages";
import { mergeAddresses } from "../../search/merge";
import { GROUP_COLOR } from "../../search/placeGroups";
import { useSearch } from "../../search/SearchProvider";
import { useAddressLookup } from "../../search/useAddressLookup";
import { useSession } from "../../session/SessionProvider";
import { accuracyText, roughFix, useTeam } from "../../team/TeamProvider";
import { useFollowIn } from "../../team/useFollowIn";
import { FlaggedRoutes } from "../../components/FlaggedRoutes";
import { ago, useNow } from "../../components/TeamSection";
import { TEAM_COLOR } from "../../components/mapShared";
import { colors, fonts } from "../../theme";
import { noteFeature, noteRouteTo, recordEvent } from "../../usage/usage";
import { useTextStyles, useColors } from "../../textSize";
import { samePlace, setFavourites, toggled, useFavourites, type Favourite } from "../../search/favourites";
import { quickPlaces } from "../../search/quickPlaces";
import { noteCards, noteEntrance, noteGo, noteTap, routeStarted } from "../../navigation/timings";
import { fetchEntrances } from "../../api/entrances";
import { fetchWhere } from "../../api/where";
import { bestEntrance, entranceLabel, entrancesFor, streetOf } from "../../search/entrances";
import { loadNotes, noteNear, saveNotes, withNote, type BlockNote } from "../../search/blockNotes";
import { BOROUGHS, type Borough } from "../../search/boroughs";
import type { ErrorBoundaryProps } from "expo-router";
import { ScreenError } from "../../components/ScreenError";

/** The one kind of place dotted on the map (Places). */
const POLICE_STATION = "Police station";

const FINDING = "Finding the address…";

interface Destination {
  point: LngLat;
  title?: string;
  /** Set when it's a whole road (no door): its name, to list the blocks on it. */
  road?: string;
  note?: string;
  /** The log entry for this pick, to add the route chosen. */
  logId?: number;
  /** A door or block: look for its entrances (OpenStreetMap) and route to the right one. */
  findEntrance?: boolean;
  /** A door's street: the route ends on it, not on a nearer road behind. Unset when it ends at an entrance. */
  street?: string;
}

// Type what the control room gave, pick the match, get both routes from
// where the phone is now. A long press on the map also sets a destination.
/** Instead of a crash: try again, with the rest of the app still there. */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <ScreenError {...props} />;
}

export default function SearchScreen() {
  const palette = useColors();
  const styles = useTextStyles(baseStyles);
  const { fix, simulated } = useLocation();
  const insets = useSafeAreaInsets();
  // A phone on its side (short and wide): the route card goes down the left, not over the map's bottom half.
  const { width: screenW, height: screenH } = useWindowDimensions();
  const sideways = screenW > screenH && screenH < 560;
  // Height of the floating search box (and any notes under it), from the top of the screen.
  const [topSpace, setTopSpace] = useState(insets.top + 72);
  const {
    boroughs,
    policeRoutes,
    vehicle,
    roads,
    mapView,
    services: servicesOn,
    transport,
    setTransport,
    policeOnMap,
    setPoliceOnMap,
    blockNamesOnMap,
    setBlockNamesOnMap,
  } = useSession();
  const { mapPoints: teamMap, members: teamMembers, code: teamCode } = useTeam();
  // "Send to team": a place picked on the map, or the destination chosen.
  const [sending, setSending] = useState<MessagePlace | null>(null);
  const { data, search, places, blockLabels, services, area: searchArea } = useSearch();
  const navigation = useNavigation();
  const log = useLog();
  const [query, setQuery] = useState("");
  // A pasted job ("Male outside Flat 3, Smith House, 54 Caledonian Road N7 8LA…"): its address parts.
  const jobFound = useMemo(() => (looksLikeJob(query) ? jobSearches(query) : []), [query]);
  const input = useRef<TextInput>(null);
  const [showOutside, setShowOutside] = useState(false);
  const [destination, setDestination] = useState<Destination | null>(null);
  const [state, setState] = useState<PlanState | null>(null);
  const request = useRef<AbortController | null>(null);
  // Routes asked for before the tap, for the likely match (navigation/prefetch.ts).
  const prefetch = useRef<Prefetch | null>(null);

  // exact: a door from the map tap, so routing looks for its entrance.
  const [tappedAt, setTapped] = useState<{
    marker: MarkerProperties;
    point: LngLat;
    exact?: boolean;
    /** A tapped building the map has no number for. */
    gap?: TappedBuilding;
    /** Tapped from too far out to tell the building: zooms in there. */
    zoomIn?: () => void;
  } | null>(null);
  const [typingDoor, setTypingDoor] = useState(false);
  const doors = useAddedDoors();
  const gapDoor = tappedAt?.gap ? doorOn(tappedAt.gap, doors.added) : undefined;
  // Named by the team's number as soon as there is one, and not once it's taken off.
  const tapped =
    tappedAt && gapDoor && tappedAt.marker.name !== FINDING
      ? { ...tappedAt, exact: true, marker: { ...tappedAt.marker, name: `${gapDoor.number} ${gapDoor.road}` } }
      : tappedAt;


  // Searching 40,000 roads on every keystroke can lag a little; let typing win.
  const deferredQuery = useDeferredValue(query);
  // A pasted job shows its address parts ("From the job"), not a search of
  // the whole text, which matched nonsense miles away (16 Nov screenshots).
  const showResults = query.trim().length >= 2 && !destination && jobFound.length === 0;
  const lookup = useAddressLookup(query, showResults);
  const area = useMemo(() => new Set(boroughs), [boroughs]);
  const results = useMemo(() => {
    const offline = search(deferredQuery);
    return lookup.state.status === "ok" ? mergeAddresses(offline, lookup.state.addresses, searchArea) : offline;
  }, [search, deferredQuery, lookup, searchArea]);
  const lookupNote =
    !showResults || lookup.state.status === "idle"
      ? null
      : lookup.state.status === "searching"
        ? "Checking full addresses…"
        : lookup.state.status === "unavailable"
          ? "No full addresses (no signal?). Showing roads only."
          : lookup.state.status === "not-configured"
            ? "Roads only: full address lookup isn't set up."
            : null;
  // Say plainly when shops, cafés and other places can't be searched yet.
  const placesNote =
    showResults && places.status !== "ready"
      ? DEMO_MODE
        ? "No shops, cafés or other places in the demo."
        : "Shops, cafés and other places haven't downloaded yet."
      : null;

  // Session → Testing shows how long the route cards took to appear.
  useEffect(() => {
    if (state?.status === "ready") noteCards();
  }, [state?.status]);

  const entranceAsk = useRef(0);
  const routeTo = useCallback(
    async (given: Destination, opts: { quiet?: boolean } = {}) => {
      let dest = given;
      request.current?.abort();
      const ask = ++entranceAsk.current;
      routeStarted();
      setDestination(dest);
      if (dest.findEntrance) {
        // The way in, not the middle of the building: asked for first (at most ~1 s).
        setState({ status: "loading", quiet: opts.quiet });
        const [lng, lat] = dest.point;
        // Only entrances that can be this building's: a door address's own
        // number, else unnumbered ones close by (further for a whole block).
        const askedAt = Date.now();
        const found = await fetchEntrances(lat, lng);
        noteEntrance(Date.now() - askedAt);
        const entrances = entrancesFor(
          found,
          dest.title ?? "",
          dest.road || !/\d/.test(dest.title ?? "") ? 40 : 20,
        );
        if (ask !== entranceAsk.current) return;
        const best = bestEntrance(entrances, dest.title ?? "");
        const way = best ? `To ${entranceLabel(best)}${entrances.length > 1 ? ` (1 of ${entrances.length} ways in)` : ""}` : null;
        dest = {
          ...dest,
          findEntrance: false,
          ...(best ? { point: [best.lng, best.lat] as LngLat, note: [way, dest.note].filter(Boolean).join(" · ") } : { street: streetOf(dest.title ?? "") }),
        };
        setDestination(dest);
      }
      if (!fix) {
        // Routed automatically when the first fix arrives (below).
        setState({ status: "error", message: "Waiting for a GPS position to route from.", waitingForFix: true });
        return;
      }
      const to = { lat: dest.point[1], lng: dest.point[0], ...(dest.street ? { street: dest.street } : {}) };
      // Already asked for before the tap? Then carry on with that.
      const pre = prefetch.current;
      prefetch.current = null;
      const ready = pre && usable(pre, prefetchKey(to, vehicle, roads, policeRoutes), fix, Date.now()) ? pre : null;
      if (pre && !ready) pre.controller.abort();
      const controller = ready?.controller ?? new AbortController();
      request.current = controller;
      setState({ status: "loading", quiet: opts.quiet });
      const from = ready?.origin.from ?? routeOrigin(fix);
      const origin = ready?.origin ?? { madeAt: Date.now(), from };
      // The standard route comes back in a second or so; the blue-light one
      // takes longer to check, so show the standard route as soon as it's here.
      const fresh = ready ? null : planRequests(from, to, { vehicle, roads, blueLight: policeRoutes, signal: controller.signal });
      const quick = ready?.quick ?? fresh!.quick;
      const full = ready ? ready.full : fresh!.full;
      // The server didn't count a plan asked for before the tap: count it now it's used.
      if (ready) recordEvent("plan");
      // Field-test recording (off unless switched on): how long each part of the plan took.
      quick.then((p) => recorder.event({ type: "plan-standard", ms: recorder.sinceStart(), standard: offered(p.standard) }), () => {});
      (full ?? quick).then(
        (p) =>
          recorder.event({
            type: "plan-full",
            ms: recorder.sinceStart(),
            standard: offered(p.standard),
            police: p.police ? offered(p.police) : null,
            fastest: p.police && p.police.durationS < p.standard.durationS ? "police" : "standard",
          }),
        (err: unknown) => recorder.event({ type: "plan-failed", ms: recorder.sinceStart(), outcome: rerouteFailure(err) ?? "error" }),
      );
      let fullDone = false;
      const failed = (err: unknown) => {
        if (err instanceof NoSignalRouteError) {
          setState({ status: "error", message: NO_SIGNAL_ROUTE_START, noSignal: true });
          return;
        }
        // Either way Google Maps and Waze come first; a slow answer may be weak signal, so it says so.
        if (err instanceof NoAnswerRouteError || err instanceof ServerDownRouteError) {
          const message = err instanceof NoAnswerRouteError ? NO_ANSWER_ROUTE_START : SERVER_DOWN_ROUTE_START;
          setState({ status: "error", message, serverDown: true });
          return;
        }
        const message = err instanceof RouteError ? err.message : "Something went wrong working out routes.";
        setState({ status: "error", message });
      };
      quick.then(
        (plan) => {
          if (!controller.signal.aborted && !fullDone) setState({ status: "ready", plan, checking: !!full, origin });
        },
        (err: unknown) => {
          // No standard route: say so now, not after the blue-light check gives up too.
          if (controller.signal.aborted || fullDone || !full) return;
          fullDone = true;
          controller.abort();
          failed(err);
        },
      );
      try {
        if (!full) {
          const plan = await quick;
          if (!controller.signal.aborted) setState({ status: "ready", plan, origin });
          return;
        }
        const plan = await full;
        fullDone = true;
        if (!controller.signal.aborted) setState({ status: "ready", plan, origin });
      } catch (err) {
        if (controller.signal.aborted || fullDone) return;
        fullDone = true;
        // The blue-light check failed but the standard route may be fine.
        const standard = await quick.catch(() => null);
        if (standard) {
          setState({ status: "ready", plan: { ...standard, noPoliceReason: "check-failed" }, origin });
          return;
        }
        failed(err);
      }
    },
    [fix, vehicle, policeRoutes, roads],
  );

  useEffect(() => () => request.current?.abort(), []);

  // Before the tap: once typing pauses on a likely match, ask for its routes.
  const target = showResults && fix && API_URL ? prefetchTarget(results) : null;
  const targetKey = target ? prefetchKey(target, vehicle, roads, policeRoutes) : null;
  useEffect(() => {
    if (!target || !targetKey || !fix) {
      // No likely match any more (more matches, or the query changed): stop asking.
      prefetch.current?.controller.abort();
      prefetch.current = null;
      return;
    }
    const t = setTimeout(() => {
      if (usable(prefetch.current, targetKey, fix, Date.now())) return;
      prefetch.current?.controller.abort();
      const controller = new AbortController();
      const from = routeOrigin(fix);
      const street = isBuilding(target) ? streetOf(target.label) : undefined;
      const to = { lat: target.lat, lng: target.lng, ...(street ? { street } : {}) };
      const { quick, full } = planRequests(from, to, {
        vehicle,
        roads,
        blueLight: policeRoutes,
        signal: controller.signal,
        prefetch: true,
      });
      const entry: Prefetch = { key: targetKey, origin: { madeAt: Date.now(), from }, quick, full, controller, failed: false };
      const failed = () => {
        entry.failed = true;
      };
      quick.catch(failed);
      full?.catch(failed);
      prefetch.current = entry;
    }, PREFETCH_PAUSE_MS);
    return () => clearTimeout(t);
    // Only when the likely match (or a choice that changes its route) changes, not on every GPS fix.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey]);
  useEffect(() => () => prefetch.current?.controller.abort(), []);

  /** Logs what was typed and what was chosen, then works out routes there. */
  const choose = (dest: Destination, typed: string, borough: string | null) => {
    // Usage counts: the borough only, and not on a demo drive.
    if (!simulated) noteRouteTo(borough);
    // A field-test trip, if recording is on: one per destination picked.
    recorder.begin({
      appVersion: APP_VERSION,
      platform: PLATFORM,
      vehicle,
      blueLight: policeRoutes,
      demo: simulated,
      query: typed,
      destination: { title: dest.title ?? "Destination", lat: dest.point[1], lng: dest.point[0] },
      gpsAccuracyM: fix?.accuracy ?? null,
    });
    const logId = log.record({
      query: typed,
      chosen: dest.title ?? "Destination",
      borough,
      lat: dest.point[1],
      lng: dest.point[0],
    });
    routeTo({ ...dest, logId });
  };

  // "Route there again" from the Log, or a place picked on the BCU screen,
  // arrives as params: a point to route to, or (q) something to search for.
  const params = useLocalSearchParams<{ lat?: string; lng?: string; title?: string; q?: string; from?: string; note?: string }>();
  const handledParams = useRef<string | null>(null);
  // A team message's note for its place ("DESK1: rear entrance"), shown while that place is the destination.
  const [teamNote, setTeamNote] = useState<{ key: string; text: string } | null>(null);
  useEffect(() => {
    if (!params.from || !params.lat || !params.lng || handledParams.current === params.from) return;
    handledParams.current = params.from;
    const title = params.title ?? "Destination";
    setQuery(title);
    setTeamNote(params.note ? { key: `${Number(params.lng)},${Number(params.lat)}`, text: params.note.slice(0, 320) } : null);
    choose(
      { point: [Number(params.lng), Number(params.lat)], title },
      "",
      boroughAt(Number(params.lat), Number(params.lng)),
    );
    // choose() is recreated each render; only new params should trigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.from, params.lat, params.lng, params.title, params.note]);

  const pick = (r: SearchResult) => {
    noteTap();
    noteFeature(r.precision === "road" ? "findRoad" : r.precision === "place" ? "findPlace" : "findAddress");
    Keyboard.dismiss();
    setQuery(r.label);
    const note = destinationNote(r);
    choose(
      {
        point: [r.lng, r.lat],
        title: r.label,
        note,
        road: r.precision === "road" ? r.road : undefined,
        findEntrance: isBuilding(r),
      },
      query,
      r.borough,
    );
  };

  const clear = () => {
    request.current?.abort();
    // An entrance still being looked up for the old destination mustn't bring it back.
    entranceAsk.current++;
    setDestination(null);
    setState(null);
    setQuery("");
    setShowOutside(false);
  };

  // Something to search for, from the BCU screen (a custody suite not mapped as a police station).
  // It may be outside the boroughs being worked, so matches everywhere show.
  useEffect(() => {
    if (!params.from || !params.q || params.lat || handledParams.current === params.from) return;
    const from = params.from;
    const q = params.q;
    const t = setTimeout(() => {
      handledParams.current = from;
      clear();
      setQuery(q);
      setShowOutside(true);
    }, 0);
    return () => clearTimeout(t);
    // clear() is recreated each render; only new params should trigger this.
  }, [params.from, params.q, params.lat]);

  // Refused for want of a GPS position: route as soon as the first fix arrives.
  const hasFix = !!fix;
  useEffect(() => {
    if (!hasFix || !destination || state?.status !== "error" || !state.waitingForFix) return;
    const t = setTimeout(() => routeTo(destination), 0);
    return () => clearTimeout(t);
    // Only when the first fix arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasFix]);

  // No signal when a destination was picked: try again the moment the phone
  // has a network again, and every 15 s meanwhile (its network state can lag).
  const connected = useNetworkState().isConnected;
  const noSignal = state?.status === "error" && !!state.noSignal;
  const wasConnected = useRef(connected);
  useEffect(() => {
    const back = wasConnected.current === false && connected === true;
    wasConnected.current = connected;
    if (!noSignal || !destination) return;
    const again = () => routeTo(destination);
    const t = back ? setTimeout(again, 500) : null;
    const every = setInterval(again, 15_000);
    return () => {
      if (t) clearTimeout(t);
      clearInterval(every);
    };
    // A new attempt only when signal comes back, or on the 15 s beat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noSignal, connected]);

  // Back from navigation: a plan from where the crew were before is never
  // offered again. After arriving, or "New destination", start clean (the map, no
  // keyboard); after End, work the routes out again from here, quietly: no
  // "Working out the standard route…" flash (three trials running).
  const handledEnd = useRef(navigation.ended);
  useEffect(() => {
    const ended = navigation.ended;
    if (!ended || handledEnd.current === ended) return;
    const t = setTimeout(() => {
      handledEnd.current = ended;
      if (ended.reason === "end" && destination) {
        routeTo(destination, { quiet: true });
        return;
      }
      clear();
    }, 0);
    return () => clearTimeout(t);
    // Only when navigation ends.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigation.ended]);

  // Police stations in the selected boroughs: dots, where they aren't drawn as
  // badges already (badges off in Account). The only kind of place dotted
  // since the 12 Dec field test; everything else is found by search.
  const policeInArea = useMemo(
    () =>
      data.status === "ready" && places.status === "ready"
        ? data.index.pointsOfInterestIn(area, new Set(["emergency"])).filter((p) => p.type === POLICE_STATION)
        : [],
    [data, places, area],
  );
  const policeCount = policeInArea.length;
  const markers = useMemo<GeoJSON.FeatureCollection | null>(() => {
    if (data.status !== "ready" || places.status !== "ready" || !policeOnMap) return null;
    // Places drawn as badges (police stations, A&E…) when those are on: not a dot over them as well.
    const badged = new Set(
      servicesOn ? (services?.features ?? []).map((f) => badgeKey(f.properties?.name, f.geometry)) : [],
    );
    const pois = policeInArea.filter((p) => !badged.has(badgeKey(p.name, { type: "Point", coordinates: [p.lng, p.lat] })));
    return {
      type: "FeatureCollection",
      features: pois.map((p) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [p.lng, p.lat] },
        properties: {
          name: p.name,
          type: p.type,
          address: p.address,
          borough: p.borough,
          color: GROUP_COLOR[p.group] ?? GROUP_COLOR.other ?? "#64748b",
        } satisfies MarkerProperties,
      })),
    };
  }, [data, places, policeInArea, policeOnMap, servicesOn, services]);

  // Blue-light routes only for someone who has said they drive for an emergency service.
  const shown = useMemo<PlanState | null>(
    () => (state?.status === "ready" && !policeRoutes ? { ...state, plan: withoutPolice(state.plan) } : state),
    [state, policeRoutes],
  );
  const plan = shown?.status === "ready" ? shown.plan : null;
  const routes = useMemo<MapRoute[]>(() => {
    if (!plan) return [];
    // The blue-light route, when there is one, in blue on top; the standard
    // route under it in grey. Alone, the standard route is the blue one.
    if (!plan.police) return [{ id: "standard", shape: plan.standard.shape, color: colors.blue }];
    return [
      { id: "standard", shape: plan.standard.shape, color: ROUTE_ALT },
      { id: "police", shape: plan.police.shape, color: colors.blue },
    ];
  }, [plan]);
  // Frame the routes once they arrive; until then, the destination and where we are.
  const here = fix ? ([fix.lng, fix.lat] as LngLat) : null;
  const hasHere = here !== null;
  const fitTo = useMemo(() => {
    if (routes.length) return routes.flatMap((r) => r.shape);
    if (!destination) return null;
    return here ? [destination.point, here] : [destination.point];
    // Only reframe when the destination or routes change, not on every GPS fix.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routes, destination, hasHere]);

  // Named blocks and estates: labelled on the map round the destination, and
  // listed for a whole road, so the crew know which block to head for.
  const destLng = destination?.point[0];
  const destLat = destination?.point[1];
  const destRoad = destination?.road;
  const blocks = useMemo(
    () =>
      data.status === "ready" && places.status === "ready" && destRoad && destLat != null && destLng != null
        ? data.index.housingOnRoad(destRoad, { lat: destLat, lng: destLng })
        : [],
    [data, places, destRoad, destLat, destLng],
  );

  const dataNote =
    data.status === "loading"
      ? "Loading roads…"
      : data.status === "error"
        ? `Search data didn't load: ${data.message}`
        : null;

  // The keyboard waits for a tap on the search bar: opening Search may be just
  // to look at the map.

  // "Where am I": the officer's exact position, to read out or share.
  const [whereOpen, setWhereOpen] = useState(false);
  // Closes itself on leaving Search (another tab, a route) and when results appear.
  const focused = useIsFocused();
  const whereWas = useRef({ focused, results: showResults });
  useEffect(() => {
    const now = { focused, results: showResults };
    const was = whereWas.current;
    whereWas.current = now;
    setWhereOpen((open) => whereStaysOpen(open, was, now));
  }, [focused, showResults]);

  // A tap on the map: what's there (the door number, road and postcode, from
  // the server), with Route here. A long press still routes straight there.
  const whatsHere = (point: LngLat, mapNumber: string | null, building?: TappedBuilding | null, zoomIn?: () => void) => {
    Keyboard.dismiss();
    setTypingDoor(false);
    if (tapped) {
      setTapped(null);
      return;
    }
    noteFeature("mapTap");
    const [lng, lat] = point;
    const borough = boroughAt(lat, lng) ?? "";
    const card = (name: string, address: string) => ({
      point,
      marker: { name, type: "Here", address, borough, color: colors.blue },
    });
    // Numbers are only added in the area the app covers.
    const covered = !outsideArea({ lat, lng });
    const gap = covered && building && !building.numbered ? building : undefined;
    setTapped({ ...card(FINDING, ""), gap, zoomIn: covered ? zoomIn : undefined });
    void fetchWhere(lat, lng).then((w) => {
      // The number drawn where they tapped wins: it's the one they can see. The
      // server's nearest door can be the next building's, or none at all.
      const nearest = mapNumber && w?.road ? `${mapNumber} ${w.road}` : (w?.door ?? null);
      // A building with no number of its own: the nearest one is a neighbour's, and says so.
      const door = nearest && gap ? `Near ${nearest}` : nearest;
      const name = door ?? w?.road ?? `Point on the map (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
      setTapped((t) => (t && t.point === point ? { ...card(name, w?.postcode ?? ""), exact: !!door, gap, zoomIn: covered ? zoomIn : undefined } : t));
    });
  };

  // The last few places routed to, one tap away: shown under the search bar
  // while it's being typed in, so they don't cover the map otherwise.
  const [typing, setTyping] = useState(false);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (blurTimer.current) clearTimeout(blurTimer.current);
  }, []);
  const { service, setDemoDrive } = useSession();
  const allPois = useMemo(
    () => (data.status === "ready" ? data.index.pointsOfInterestIn(new Set(BOROUGHS), new Set(["emergency", "health"])) : []),
    // The place list arrives after the roads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, places.status],
  );
  // Nearest from where the phone is, worked out again every ~200 m, not on every fix.
  const roughLat = fix ? Math.round(fix.lat * 500) / 500 : null;
  const roughLng = fix ? Math.round(fix.lng * 500) / 500 : null;
  const quick = useMemo(
    () => quickPlaces(service, roughLat != null && roughLng != null ? { lat: roughLat, lng: roughLng } : null, allPois),
    [service, roughLat, roughLng, allPois],
  );
  const favourites = useFavourites();
  // Starring says where the place has gone, so it doesn't look like nothing happened.
  const [favNote, setFavNote] = useState<string | null>(null);
  useEffect(() => {
    if (!favNote) return;
    const t = setTimeout(() => setFavNote(null), 3500);
    return () => clearTimeout(t);
  }, [favNote]);
  const [notes, setNotes] = useState<BlockNote[]>(() => loadNotes());
  const toggleFavourite = (f: Favourite) => {
    const next = toggled(favourites, f);
    setFavourites(next);
    if (next.length > favourites.length) noteFeature("saveFavourite");
    setFavNote(
      next.length > favourites.length
        ? `★ ${f.name} saved. Tap the search box, or Session → Favourites, to go there.`
        : `Removed ${f.name} from favourites.`,
    );
  };
  const entries = log.entries;
  const recent = useMemo(() => {
    const seen = new Set<string>();
    const out: typeof entries = [];
    for (const e of entries) {
      const key = `${e.chosen}|${e.lat.toFixed(5)}|${e.lng.toFixed(5)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(e);
      if (out.length === 3) break;
    }
    return out;
  }, [entries]);

  const hint = !destination && !showResults && !tapped && recent.length === 0 && !(navigation.resumable && !navigation.active);
  const [hintHeight, setHintHeight] = useState(0);
  /** Zoomed in far enough to tap a building. */
  const [closeIn, setCloseIn] = useState(false);
  // A colleague tapped on the map: their card, with when and how well they were last placed.
  const [mateId, setMateId] = useState<string | null>(null);
  const mate = mateId ? (teamMembers.find((m) => m.memberId === mateId) ?? null) : null;
  const followIn = useFollowIn();
  const now = useNow();

  const destTeamNote =
    destination && teamNote?.key === `${destination.point[0]},${destination.point[1]}` ? teamNote.text : undefined;

  return (
    <View style={styles.screen}>
      {/* No app header: the map fills the screen and the search box floats on it. */}
      <Tabs.Screen options={{ headerShown: false }} />
      <View style={styles.body}>
        <LiveMap
          onWhereAmI={() => {
            noteFeature("whereAmI");
            Keyboard.dismiss();
            setWhereOpen(true);
          }}
          overlayTop={topSpace}
          // Clear of the hint, which covered Recentre.
          overlayBottom={destination ? 18 : hint ? hintHeight + 4 : 0}
          team={teamMap}
          view={mapView}
          viewControl
          vehicleArrow
          routes={routes}
          restrictions={restrictionPoints(plan?.police)}
          labels={blockLabels}
          // A tapped point or place gets its pin straight away, before Route here.
          destination={destination?.point ?? tapped?.point}
          onLongPress={(point) => {
            noteFeature("mapHold");
            choose(
              { point, title: `Point on the map (${point[1].toFixed(5)}, ${point[0].toFixed(5)})` },
              "",
              boroughAt(point[1], point[0]),
            );
          }}
          fitTo={fitTo}
          // Not over the routes: the place chooser (the dots' key) is hidden then too.
          markers={showResults || destination ? null : markers}
          onMarkerPress={(marker, point) => setTapped({ marker, point })}
          onTeamPress={(id) => {
            setTapped(null);
            setMateId(id);
          }}
          // A tap elsewhere puts a colleague's card away first.
          onPress={destination || showResults ? undefined : (p, n, b, z) => (mateId ? setMateId(null) : whatsHere(p, n, b, z))}
          buildingTaps
          onCloseIn={setCloseIn}
        />
        {!showResults && !destination && (
          <View style={[styles.belowBar, { top: topSpace - 4 }]} pointerEvents="box-none">
            <PlacesControl
              police={policeOnMap}
              onPolice={setPoliceOnMap}
              lines={transport}
              onLines={setTransport}
              blockNames={blockNamesOnMap}
              onBlockNames={setBlockNamesOnMap}
              policeCount={places.status === "ready" ? policeCount : null}
            />
          </View>
        )}
        {navigation.resumable && !navigation.active && !destination && !showResults && !tapped && (
          // Closed or reloaded mid-route: the route back in one tap, never restarted silently.
          <View style={styles.resumeCard}>
            <Text style={styles.resumeNote}>The app was closed during a route.</Text>
            <Pressable
              accessibilityRole="button"
              style={styles.resumeButton}
              onPress={() => {
                navigation.resume();
                router.push("/navigate");
              }}
            >
              <Text style={styles.resumeText} numberOfLines={2}>
                Resume route to {navigation.resumable.destination.title}
              </Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={navigation.dismissResume} hitSlop={12}>
              <Text style={styles.resumeNote}>Not now</Text>
            </Pressable>
          </View>
        )}
        {tapped && !destination && !showResults && (
          <MarkerCard
            marker={tapped.marker}
            favourite={favourites.some((f) => samePlace(f, { lat: tapped.point[1], lng: tapped.point[0] }))}
            onToggleFavourite={
              tapped.marker.name === FINDING
                ? undefined
                : () =>
                    toggleFavourite({
                      name: tapped.marker.name,
                      lat: tapped.point[1],
                      lng: tapped.point[0],
                      borough: tapped.marker.borough || null,
                    })
            }
            away={fix ? formatDistance(distanceM(fix, { lat: tapped.point[1], lng: tapped.point[0] })) : undefined}
            onClose={() => setTapped(null)}
            other={
              teamCode && tapped.marker.name !== FINDING
                ? {
                    label: "Send to team",
                    onPress: () =>
                      setSending({
                        lat: tapped.point[1],
                        lng: tapped.point[0],
                        label: [tapped.marker.name, tapped.marker.address].filter(Boolean).join(", "),
                      }),
                  }
                : undefined
            }
            onRoute={() => {
              noteTap();
              const { marker, point, exact } = tapped;
              setTapped(null);
              // Before the address is back, it's a point on the map.
              const title =
                marker.name === FINDING ? `Point on the map (${point[1].toFixed(5)}, ${point[0].toFixed(5)})` : marker.name;
              setQuery(title);
              choose({ point, title, findEntrance: exact }, "", marker.borough);
            }}
            typingTop={tapped.gap && typingDoor ? topSpace + 4 : undefined}
          >
            {tapped.gap && tapped.marker.name !== FINDING && (
              <DoorNumber
                key={tapped.point.join()}
                at={{ lat: tapped.gap.at[1], lng: tapped.gap.at[0] }}
                on={doors.on}
                added={gapDoor}
                onTyping={setTypingDoor}
              />
            )}
            {doors.on && tapped.zoomIn && tapped.marker.name !== FINDING && (
              <ZoomInToAdd
                onZoom={() => {
                  tapped.zoomIn?.();
                  setTapped(null);
                }}
              />
            )}
          </MarkerCard>
        )}
        {mate && !destination && !showResults && (
          <MarkerCard
            marker={{
              name: mate.callsign,
              type: "Team",
              address: "",
              borough: boroughAt(mate.lat, mate.lng) ?? "",
              color: TEAM_COLOR,
            }}
            away={fix ? formatDistance(distanceM(fix, mate)) : undefined}
            lines={[
              {
                text: `Updated ${ago(now - mate.at)} (${new Date(mate.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })})`,
                warn: now - mate.at > 5 * 60_000,
              },
              mate.accuracy != null
                ? {
                    text: `GPS ${accuracyText(mate.accuracy)}${roughFix(mate.accuracy) ? ": their position may be well off" : ""}`,
                    warn: roughFix(mate.accuracy),
                  }
                : { text: "GPS accuracy not shared (older app)" },
              ...(followIn.error ? [{ text: followIn.error, warn: true }] : []),
            ]}
            onClose={() => setMateId(null)}
            onRoute={() => {
              noteTap();
              setMateId(null);
              const title = `${mate.callsign} (last seen ${new Date(mate.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })})`;
              setQuery(title);
              choose({ point: [mate.lng, mate.lat], title }, "", boroughAt(mate.lat, mate.lng));
            }}
            other={
              mate.track.length >= 2
                ? { label: "Follow in", onPress: () => void followIn.follow(mate), busy: followIn.following === mate.memberId }
                : undefined
            }
          />
        )}
        {favNote && (
          <View style={[styles.recent, styles.favNote, { top: topSpace + 6 }]} accessibilityRole="alert">
            <Text style={styles.favNoteText}>{favNote}</Text>
          </View>
        )}
        {typing && !destination && !showResults && !tapped && (quick.length > 0 || favourites.length > 0 || recent.length > 0) && (
          <View style={[styles.recent, { top: topSpace + 6 }]}>
            {quick.map((q) => (
              <Pressable
                key={q.label}
                accessibilityRole="button"
                accessibilityLabel={`${q.label}: ${q.place.name}, ${formatDistance(q.metres)}${q.note ? `. ${q.note}` : ""}`}
                onPress={() => {
                  noteFeature("nearest");
                  setQuery(q.place.name);
                  choose({ point: [q.place.lng, q.place.lat], title: q.place.name }, "", q.place.borough);
                }}
                style={({ pressed }) => [styles.recentRow, pressed && { opacity: 0.7 }]}
              >
                <View style={styles.recentText}>
                  <Text style={styles.recentName} numberOfLines={1}>
                    ➜ {q.label}: {q.place.name}
                  </Text>
                  {q.note && <Text style={styles.recentNote}>{q.note}</Text>}
                </View>
                <Text style={styles.recentMeta}>{formatDistance(q.metres)}</Text>
              </Pressable>
            ))}
            {favourites.length > 0 && <Text style={styles.recentLabel}>Favourites</Text>}
            {favourites.slice(0, 5).map((f) => (
              <Pressable
                key={`${f.lat},${f.lng}`}
                accessibilityRole="button"
                accessibilityLabel={`Route to ${f.name}`}
                onPress={() => {
                  noteFeature("favourite");
                  setQuery(f.name);
                  choose({ point: [f.lng, f.lat], title: f.name }, "", (f.borough as Borough | null) ?? null);
                }}
                style={({ pressed }) => [styles.recentRow, pressed && { opacity: 0.7 }]}
              >
                <Text style={styles.recentText} numberOfLines={1}>
                  ★ {f.name}
                </Text>
                {f.borough && <Text style={styles.recentMeta}>{f.borough}</Text>}
              </Pressable>
            ))}
            {recent.length > 0 && <Text style={styles.recentLabel}>Recent</Text>}
            {recent.map((e) => (
              <Pressable
                key={e.id}
                accessibilityRole="button"
                accessibilityLabel={`Route to ${e.chosen} again`}
                onPress={() => {
                  noteFeature("recent");
                  setQuery(e.chosen);
                  choose({ point: [e.lng, e.lat], title: e.chosen }, "", e.borough);
                }}
                style={({ pressed }) => [styles.recentRow, pressed && { opacity: 0.7 }]}
              >
                <Text style={styles.recentText} numberOfLines={1}>
                  ↻ {e.chosen}
                </Text>
                {e.borough && <Text style={styles.recentMeta}>{e.borough}</Text>}
              </Pressable>
            ))}
          </View>
        )}
        {hint && (
          <View style={styles.hint} pointerEvents="none" onLayout={(e) => setHintHeight(Math.round(e.nativeEvent.layout.height))}>
            <Text style={styles.hintText}>
              {closeIn && doors.on ? "Tap a building to see or add its number." : "Type an address above, or press and hold on the map."}
            </Text>
          </View>
        )}
        {showResults && (
          <View style={[styles.results, { paddingTop: topSpace }]}>
            <SearchResultsList
              results={results}
              showOutside={showOutside}
              onToggleOutside={() => setShowOutside((v) => !v)}
              onPick={pick}
              from={fix}
              emptyText={
                data.status === "ready"
                  ? "No matches in your area. Check the spelling, or add it below if it's a block or estate."
                  : "Search data is still loading."
              }
              footer={
                data.status === "ready" ? (
                  <AddPlaceForm initialName={query.replace(/^\d+\s*/, "")} onSaved={(name) => setQuery(name)} />
                ) : null
              }
            />
          </View>
        )}
      </View>

      <View
        // Sideways with routes shown: the search box moves right, so the route card has the left side's full height.
        style={[styles.floating, { top: insets.top + 8 }, sideways && destination ? { left: "50%" } : null]}
        onLayout={(e) => setTopSpace(insets.top + 8 + e.nativeEvent.layout.height)}
        pointerEvents="box-none"
      >
        <View style={styles.searchBar}>
          <TextInput
            ref={input}
            value={query}
            onChangeText={(t) => {
              setQuery(t);
              setShowOutside(false);
              if (destination) {
                request.current?.abort();
                setDestination(null);
                setState(null);
              }
            }}
            placeholder="Address, postcode, or a place like Costa"
            placeholderTextColor={palette.muted}
            autoCorrect={false}
            autoCapitalize="words"
            returnKeyType="search"
            onFocus={() => {
              if (blurTimer.current) clearTimeout(blurTimer.current);
              setTyping(true);
            }}
            // A moment's grace, so a tap on a recent place lands before the list goes.
            onBlur={() => {
              blurTimer.current = setTimeout(() => setTyping(false), 250);
            }}
            accessibilityLabel="Address from the control room"
            style={styles.input}
          />
          {query.length > 0 && (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={clear} style={styles.clear}>
              <Text style={styles.clearText}>✕</Text>
            </Pressable>
          )}
        </View>
        {/* Pasted the job from the control room: the address parts in it, one tap each. */}
        {!destination && jobFound.length > 0 && (
          <View style={styles.job} accessibilityLabel="Addresses found in the job">
            <Text style={styles.jobTitle}>From the job</Text>
            {jobFound.map((q) => (
              <Pressable
                key={q}
                accessibilityRole="button"
                accessibilityLabel={`Search for ${q}`}
                onPress={() => {
                  noteFeature("pasteJob");
                  setQuery(q);
                  setShowOutside(false);
                }}
                style={({ pressed }) => [styles.jobChip, pressed && { opacity: 0.8 }]}
              >
                <Text style={styles.jobChipText}>{q}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {dataNote && <Text style={styles.dataNote}>{dataNote}</Text>}
        {data.status === "ready" && boroughs.length === 0 && !destination && (
          // Before anything else: results are sorted by the area being worked.
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pick the boroughs you're working, in Account"
            onPress={() => router.push("/account")}
            style={({ pressed }) => [styles.areaPrompt, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.areaPromptText}>Pick your area to see its matches first.</Text>
            <Text style={styles.areaPromptButton}>Pick area</Text>
          </Pressable>
        )}
        {/* A message from the team: where to go, a caution, a note. */}
        <TeamMessageCard />
        {/* In a team with a destination chosen: send it, e.g. from the office to a crew. */}
        {teamCode && destination && (
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              setSending({ lat: destination.point[1], lng: destination.point[0], label: destination.title ?? "Destination" })
            }
            style={({ pressed }) => [styles.sendTeam, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.sendTeamText}>Send this place to the team</Text>
          </Pressable>
        )}
        {lookupNote && <Text style={styles.dataNote}>{lookupNote}</Text>}
        {placesNote && <Text style={styles.dataNote}>{placesNote}</Text>}
        {!destination && <FlaggedRoutes />}
        <GpsStatus />

      </View>
      {destination && shown && (
        <RoutePanel
          side={sideways ? { top: insets.top + 8 } : undefined}
          state={shown}
          destination={{ lat: destination.point[1], lng: destination.point[0] }}
          title={destination.title}
          favourite={favourites.some((f) => samePlace(f, { lat: destination.point[1], lng: destination.point[0] }))}
          onToggleFavourite={() =>
            toggleFavourite({
              name: destination.title ?? "Saved place",
              lat: destination.point[1],
              lng: destination.point[0],
              borough: boroughAt(destination.point[1], destination.point[0]),
            })
          }
          note={
            [destination.note, plan?.endsNearby ? "Closed to cars at this hour: the route ends at the nearest open road." : null, plan?.usesClosedRoads ? "No open road there now: this route uses roads closed to cars at this hour." : null]
              .filter(Boolean)
              .join(" ") || undefined
          }
          teamNote={destTeamNote}
          noteKey={`${destination.point[0]},${destination.point[1]}`}
          blockNote={noteNear(notes, { lat: destination.point[1], lng: destination.point[0] })?.note}
          onSaveNote={
            destination.road
              ? undefined
              : (text) => {
                  const next = withNote(
                    notes,
                    { lat: destination.point[1], lng: destination.point[0], name: destination.title ?? "Saved place" },
                    text,
                  );
                  setNotes(next);
                  saveNotes(next);
                  if (text.trim()) noteFeature("blockNote");
                }
          }
          blocks={blocks}
          onPickBlock={(b) => {
            setQuery(b.name);
            choose({ point: [b.lng, b.lat], title: `${b.name}, ${destination.road}` }, query, b.borough);
          }}
          onClose={clear}
          onRetry={() => routeTo(destination)}
          // The browser test version with no location: try it on the demo drive instead.
          onUseDemo={Platform.OS === "web" && !simulated ? () => setDemoDrive(true) : undefined}
          onOpenExternal={(app) => {
            noteFeature("openExternal");
            if (destination.logId) log.setRoute(destination.logId, app);
          }}
          onGo={(kind) => {
            if (shown.status !== "ready") return;
            if (destination.logId) log.setRoute(destination.logId, kind);
            // An old plan, or one from somewhere else: go now, and re-route from here at once.
            // Not on a demo drive: navigating puts the demo car at the route's start anyway.
            const stale = !simulated && (!shown.origin || planIsStale(shown.origin, fix, Date.now()));
            recorder.event({ type: "go", kind, staleRefresh: stale });
            noteGo();
            noteFeature(kind === "police" ? "driveBlueLight" : "driveStandard");
            navigation.start(
              kind,
              shown.plan,
              {
                lat: destination.point[1],
                lng: destination.point[0],
                title: destination.title ?? "Destination",
                ...(destination.street ? { street: destination.street } : {}),
                ...(destTeamNote ? { teamNote: destTeamNote } : {}),
              },
              undefined,
              stale,
            );
            router.push("/navigate");
          }}
        />
      )}
      {whereOpen && (
        <WhereAmI
          fix={fix}
          index={data.status === "ready" ? data.index : null}
          onClose={() => setWhereOpen(false)}
          bottomInset={8}
          topInset={topSpace}
        />
      )}
      {sending && <SendToTeam place={sending} onClose={() => setSending(null)} />}
    </View>
  );
}

/** A door or a block: somewhere with a way in, on a street. */
function isBuilding(r: SearchResult) {
  return r.precision === "door" || r.placeType === "Block of flats" || r.placeType === "Building";
}

/** A route as the field-test recorder keeps it. */
function offered(r: Route | PoliceRoute) {
  return {
    etaS: Math.round(r.durationS),
    distanceM: Math.round(r.distanceM),
    ...("restrictions" in r ? { restrictions: r.restrictions.map((x) => x.description) } : {}),
  };
}

const baseStyles = StyleSheet.create({
  recentName: { color: colors.fg, fontFamily: fonts.bodySemiBold, fontSize: 17 },
  recentNote: { color: colors.amber, fontFamily: fonts.body, fontSize: 14 },
  resumeCard: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 12,
    backgroundColor: colors.panel,
    borderColor: colors.amber,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 10,
    alignItems: "center",
  },
  resumeNote: { color: colors.muted, fontFamily: fonts.body, fontSize: 15, textAlign: "center" },
  resumeButton: {
    backgroundColor: colors.amber,
    borderRadius: 10,
    minHeight: 60,
    paddingHorizontal: 16,
    justifyContent: "center",
    alignItems: "center",
    alignSelf: "stretch",
  },
  resumeText: { color: "#1a1200", fontFamily: fonts.displayBold, fontSize: 19, textAlign: "center" },
  screen: { flex: 1, backgroundColor: colors.bg },
  // The search box floats over the map, as a rounded bar with a shadow.
  floating: { position: "absolute", left: 10, right: 10, gap: 6 },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.panel,
    borderRadius: 28,
    paddingLeft: 18,
    paddingRight: 6,
    minHeight: 56,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  input: {
    flex: 1,
    color: colors.fg,
    fontFamily: fonts.body,
    fontSize: 18,
    paddingVertical: 14,
    outlineStyle: "none",
  } as object,
  clear: { padding: 12 },
  clearText: { color: colors.muted, fontSize: 20 },
  areaPrompt: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: colors.panel,
    borderColor: colors.amber,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  areaPromptText: { flex: 1, color: colors.fg, fontFamily: fonts.bodyMedium, fontSize: 15, lineHeight: 20 },
  areaPromptButton: { color: colors.amber, fontFamily: fonts.displayBold, fontSize: 16 },
  sendTeam: {
    alignSelf: "flex-start",
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: colors.panel,
    borderColor: colors.blue,
    borderWidth: 1,
  },
  sendTeamText: { color: colors.fg, fontFamily: fonts.bodySemiBold, fontSize: 15 },
  job: {
    gap: 8,
    backgroundColor: colors.panel,
    borderColor: colors.amber,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  jobTitle: { color: colors.muted, fontFamily: fonts.displaySemiBold, fontSize: 13, letterSpacing: 1.2, textTransform: "uppercase" },
  jobChip: {
    minHeight: 48,
    justifyContent: "center",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  jobChipText: { color: colors.fg, fontFamily: fonts.bodySemiBold, fontSize: 16 },
  dataNote: {
    color: colors.fg,
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 18,
    backgroundColor: colors.panel,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
    overflow: "hidden",
    opacity: 0.95,
  },
  belowBar: { position: "absolute", left: 0, right: 0, bottom: 0 },
  body: { flex: 1 },
  results: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.bg },
  hint: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 12,
    backgroundColor: colors.panel,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  hintText: { color: colors.muted, fontFamily: fonts.body, fontSize: 14, textAlign: "center" },
  favNote: { zIndex: 5, borderColor: colors.amber },
  favNoteText: { color: colors.fg, fontFamily: fonts.bodyMedium, fontSize: 15 },
  recent: {
    position: "absolute",
    left: 12,
    right: 12,
    backgroundColor: colors.panel,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  recentLabel: {
    color: colors.muted,
    fontFamily: fonts.displaySemiBold,
    fontSize: 13,
    letterSpacing: 1.5,
    textTransform: "uppercase",
  },
  recentRow: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderTopColor: colors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  recentText: { flex: 1, color: colors.fg, fontFamily: fonts.bodySemiBold, fontSize: 17 },
  recentMeta: { color: colors.muted, fontFamily: fonts.body, fontSize: 13 },
});
