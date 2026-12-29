import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { router } from "expo-router";
import { useNetworkState } from "expo-network";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { fetchRoutes, restrictionPoints, type RoutePlan } from "../api/routes";
import { fetchFollow } from "../api/teams";
import { queueSamples } from "../learning/queue";
import { wayTimes, type Observation } from "../learning/timing";
import { GpsStatus } from "../components/GpsStatus";
import { useElapsed } from "../components/useElapsed";
import { LiveMap } from "../components/LiveMap";
import type { MapRoute } from "../components/mapShared";
import { ExternalLinks } from "../components/RoutePanel";
import { formatDistance, formatMinutes, roadLabel } from "../format";
import { useDrivingService } from "../location/drivingService";
import { usePrecise } from "../location/precision";
import { routeOrigin, useLocation } from "../location/LocationProvider";
import { useNavigation, type RouteKind } from "../navigation/NavigationProvider";
import {
  offRouteText,
  policeReroute,
  RETRY_AFTER_FAILURE_MS,
  rerouteAllowed,
  rerouteFailure,
  type LastReroute,
  type RerouteFailure,
} from "../navigation/reroute";
import { actionClips } from "../navigation/directionClips";
import { clearRoutine, hush, onSpeech, say, setVoiceOnline } from "../navigation/speaker";
import { speakable } from "../navigation/spokenText";
import { arrivalSide, instructionWithPlace, nextCallout } from "../navigation/voice";
import { noteTurnCard } from "../navigation/timings";
import { store } from "../storage/store";
import { recordEvent } from "../usage/usage";
import { demoDriveStartedAt, setDemoPath } from "../demo/demoDrive";
import { recorder, useRecorder } from "../fieldtest/instance";
import { MARKS, type MarkTag } from "../fieldtest/trip";
import {
  linkBanner,
  mayAnnounceReroute,
  nextLink,
  ONLINE,
  onReconnect,
  wayBack,
  type LinkEvent,
  type LinkState,
} from "../navigation/connectivity";
import { useSearch } from "../search/SearchProvider";
import { useSession } from "../session/SessionProvider";
import { useTeam } from "../team/TeamProvider";
import { DestinationCautions } from "../components/DestinationCautions";
import {
  maneuverArrow,
  comingUp,
  upcomingInstruction,
  OFF_ROUTE_FIXES,
  briefInstruction,
  thenText,
  repeatTurn,
  REPEAT_AFTER_GO_MS,
  courseDiff,
  offRouteCount,
  prepare,
  pointAlong,
  progressAt,
  type PreparedRoute,
  type Progress,
} from "../navigation/progress";
import { colors, fonts } from "../theme";
import { flagRoute } from "../flags";
import { loadNotes, noteNear } from "../search/blockNotes";
import { useTextStyles } from "../textSize";
import type { ErrorBoundaryProps } from "expo-router";
import { ScreenError } from "../components/ScreenError";
import { TeamMessageCard } from "../components/TeamMessageCard";
import { routeToMessage } from "../team/routeToMessage";
import { useStopped } from "../navigation/stopped";
import { doorNumberOf } from "../components/mapShared";

/** A second END press sooner than this after arming is the same tap arriving twice. */
const SAME_TAP_MS = 350;
/** How long a tap takes to finish: END waits this long so the tap doesn't land on the screen behind. */
const TAP_DONE_MS = 400;
const DEMO_GRACE_MS = 5000;
const ARRIVAL_GRACE_MS = 10_000;

interface Timing {
  prepared: PreparedRoute | null;
  obs: Observation[];
}

/** Queues the road times measured on a route, and starts afresh on the next. */
function flushTiming(t: Timing, next: PreparedRoute | null): Timing {
  if (t.prepared?.route.ways && t.obs.length > 1) {
    queueSamples(wayTimes(t.prepared.route.ways, t.prepared.cumulative, t.obs));
  }
  return { prepared: next, obs: [] };
}

/** Turn-by-turn guidance, readable at a glance by the operator. */
/** Degrees between the car's course and the route's direction where it is; null when not moving. */
function headingOff(prepared: PreparedRoute, progress: Progress, fix: { course: number | null; speed: number | null }) {
  // From about 3 mph: the 30 Oct missed turns were all made crawling in traffic.
  if (fix.course == null || fix.speed == null || fix.speed < COURSE_FROM_MS) return null;
  const here = pointAlong(prepared, progress.along);
  return here ? courseDiff(fix.course, here.course) : null;
}

/** A phone's course is steady enough to compare from this speed, m/s. */
const COURSE_FROM_MS = 1.4;

/** Drawn on the route line when GPS puts the vehicle within this of it, metres. */
const SNAP_DRAW_M = 30;

/**
 * Instead of a crash mid-drive: try again, or carry on in Google Maps or
 * Waze to the same place, or end. The crew is never left with nothing.
 */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <NavigateError {...props} />;
}

function NavigateError(props: ErrorBoundaryProps) {
  const { active, stop } = useNavigation();
  const dest = active?.destination;
  return (
    <ScreenError {...props}>
      {dest && <ExternalLinks lat={dest.lat} lng={dest.lng} prominent />}
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          stop("end");
          if (router.canGoBack()) router.back();
          else router.replace("/search");
        }}
        style={({ pressed }) => [{ minHeight: 52, alignItems: "center", justifyContent: "center" }, pressed && { opacity: 0.8 }]}
      >
        <Text style={{ color: "#ff8a8d", fontSize: 18, fontWeight: "700" }}>End navigation</Text>
      </Pressable>
    </ScreenError>
  );
}

export default function NavigateScreen() {
  const styles = useTextStyles(baseStyles);
  // Screen stays on while navigating. Ending quickly can release the lock
  // before it has taken hold; that's harmless, so it isn't an error.
  useEffect(() => {
    activateKeepAwakeAsync("navigate").catch(() => {});
    return () => {
      deactivateKeepAwake("navigate").catch(() => {});
    };
  }, []);
  const { active, replan, rerouteNow, stop, resumable, resume, dismissResume } = useNavigation();
  // Usage counts: one navigation session per time this screen opens.
  useEffect(() => recordEvent("navigation"), []);
  // The turn card is on screen from the first render: GO took this long (Session → Testing).
  useEffect(() => noteTurnCard(), []);
  const { fix: lastFix, simulated, facing } = useLocation();
  // Directions and voice carry on with the screen locked (Android).
  useDrivingService("navigate", !simulated);
  usePrecise("navigate", !simulated);
  // When this screen opened. On a demo drive, a fix from before then is from
  // the patrol, not the route the car is about to be put on: not used.
  const [openedAt] = useState(() => Date.now());
  const fix = simulated && lastFix && lastFix.timestamp < openedAt ? null : lastFix;
  // Stopped: door numbers on the map, to find the door (they crowd the road while moving).
  const stopped = useStopped(fix);
  const { blockLabels } = useSearch();
  const { vehicle, voice: voiceOn, setVoice, mapView, roads, learning, demoDrive, policeRoutes, mapLook } = useSession();
  const { mapPoints: teamMap } = useTeam();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const landscape = width > height;
  // A small phone held upright: a tighter turn card, so the map keeps half the screen.
  const compact = !landscape && height < 760;
  // Too narrow for the route badge beside the arrival time: it goes under the road.
  // Sideways, the panel is the side column (42% of the width), not the whole screen.
  const narrow = (width > height ? width * 0.42 : width) < 400;

  const prepared = useMemo(() => (active ? prepare(active.route) : null), [active]);
  // Whether the last new route came from a quiet refresh (no "Re-routing", no "New route").
  const replanQuiet = useRef(false);
  // The crew's own note on the block they're going to, if they wrote one (Search).
  const destLat = active?.destination.lat;
  const destLng = active?.destination.lng;
  const blockNote = useMemo(
    () => (destLat != null && destLng != null ? noteNear(loadNotes(), { lat: destLat, lng: destLng })?.note : undefined),
    [destLat, destLng],
  );

  // The demo drive follows the route being navigated, from its first point,
  // and goes back on patrol afterwards.
  // A resumed route carries on from where the car would have got to.
  const shape = active?.route.shape;
  const routeAt = active?.routeAt;
  useEffect(() => {
    if (!simulated || !shape) return;
    setDemoPath(shape, Date.now(), routeAt);
    return () => setDemoPath(null);
  }, [simulated, shape, routeAt]);

  // Progress along the route, updated once per GPS fix. The last segment
  // carries forward so a route doubling back on itself snaps to the right leg.
  const [track, setTrack] = useState<{
    prepared: typeof prepared;
    fixAt: number;
    progress: Progress | null;
    offCount: number;
  }>({ prepared: null, fixAt: 0, progress: null, offCount: 0 });
  if (prepared && fix && (fix.timestamp !== track.fixAt || prepared !== track.prepared)) {
    const fresh = prepared !== track.prepared;
    const progress = progressAt(prepared, fix, fresh ? 0 : (track.progress?.segment ?? 0));
    setTrack({
      prepared,
      fixAt: fix.timestamp,
      progress,
      // The demo car's first fixes can still be from before it was put on
      // this route: never call those off route.
      offCount:
        fresh || (simulated && fix.timestamp - demoDriveStartedAt() < DEMO_GRACE_MS)
          ? 0
          : offRouteCount(
              track.offCount,
              progress.offRouteBy,
              fix.accuracy,
              headingOff(prepared, progress, fix),
              progress.nearTurnM,
            ),
    });
  }
  const progress = track.prepared === prepared ? track.progress : null;
  // Until the first fix on this screen (on the demo drive, the car's next
  // tick), the card shows the first turn from the route's start, which is
  // where the phone was when the route was planned: no "Waiting for GPS…".
  const startCard = useMemo(() => {
    const first = prepared?.route.shape[0];
    return prepared && first ? progressAt(prepared, { lng: first[0], lat: first[1] }) : null;
  }, [prepared]);
  const card = progress ?? startCard;
  const offRoute = track.prepared === prepared && track.offCount >= OFF_ROUTE_FIXES;

  // Signal. Guidance carries on without it (the route is on the phone); only
  // re-routes need it. When it comes back: re-route at once if off the line,
  // otherwise make the refresh that failed, quietly (navigation/connectivity.ts).
  const [linkState, setLinkState] = useState<LinkState>(ONLINE);
  // With no signal, the voice comes from those on the phone (Android's network voices can't speak).
  useEffect(() => setVoiceOnline(linkState.link === "online"), [linkState.link]);
  const linkRef = useRef(linkState);
  const onLink = useCallback((event: LinkEvent) => {
    linkRef.current = nextLink(linkRef.current, event);
    setLinkState(linkRef.current);
  }, []);
  const network = useNetworkState();
  const connected = network.isConnected;
  // Bumped when the network comes back with something to do: starts a re-route at once.
  const [reconnected, setReconnected] = useState<{ n: number; quiet: boolean }>({ n: 0, quiet: false });
  const wasConnected = useRef(connected);
  const offRouteNow = useRef(offRoute);
  useEffect(() => {
    offRouteNow.current = offRoute;
  }, [offRoute]);
  useEffect(() => {
    const before = wasConnected.current;
    wasConnected.current = connected;
    if (connected === false) onLink({ type: "network-down" });
    else if (connected === true && before === false) {
      const owed = onReconnect(linkRef.current, offRouteNow.current);
      onLink({ type: "network-up" });
      if (owed) setReconnected((r) => ({ n: r.n + 1, quiet: owed === "refresh" }));
    }
  }, [connected, onLink]);
  const handledReconnect = useRef(0);

  // Field-test recording (off unless switched on): breadcrumbs, the first
  // ETA once moving, each time off the line, and signal changes.
  useEffect(() => {
    if (fix)
      recorder.event({ type: "fix", lat: fix.lat, lng: fix.lng, speed: fix.speed, heading: fix.course, accuracy: fix.accuracy });
  }, [fix]);
  const etaSaid = useRef<unknown>(null);
  useEffect(() => {
    if (!progress || etaSaid.current === prepared) return;
    etaSaid.current = prepared;
    recorder.event({ type: "eta", etaS: Math.round(progress.remainingS) });
  }, [progress, prepared]);
  useEffect(() => {
    if (offRoute && fix && progress) {
      recorder.event({ type: "off-route", offByM: Math.round(progress.offRouteBy), lat: fix.lat, lng: fix.lng });
    }
    // Once per time off the line.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offRoute]);
  useEffect(() => {
    recorder.event({ type: "signal", state: linkState.link });
  }, [linkState.link]);
  // Arriving ends the trip, whether or not End is tapped after; not in the
  // first few seconds, when a stale fix (or the demo car before it's put on
  // the route) can sit by the destination.
  const arrived = !!progress?.arrived && !!fix && fix.timestamp - openedAt > ARRIVAL_GRACE_MS;
  useEffect(() => {
    if (arrived) recorder.end("arrived");
  }, [arrived]);

  // Off route for a few seconds, or asked for (an old plan, "Re-route now"),
  // or signal back after a failure: get a new route from here, same kind.
  const inFlight = useRef<AbortController | null>(null);
  const last = useRef<LastReroute | null>(null);
  const handledAsk = useRef(0);
  // A re-route gives up after 30 s; "No signal" only when the network itself failed.
  const [failed, setFailed] = useState<RerouteFailure>(null);
  // Waiting for the first new route (not for the blue-light check after it).
  const [rerouting, setRerouting] = useState(false);
  const reroutingFor = useElapsed(rerouting);
  useEffect(() => {
    if (!active || !fix) return;
    const asked = active.rerouteAsked !== handledAsk.current;
    // Signal back: don't wait out the 10 s after the failure.
    const back = reconnected.n !== handledReconnect.current;
    const forced = asked || back;
    if (!forced && (!offRoute || inFlight.current)) return;
    if (!rerouteAllowed(last.current, Date.now(), forced)) return;
    handledAsk.current = active.rerouteAsked;
    handledReconnect.current = reconnected.n;
    // A refresh on the line, when signal returns, changes nothing on screen until the new route is in.
    // So does freshening an old plan on Go while still on its line: no "Re-routing" for a clean start.
    const quiet = (back && !asked && reconnected.quiet && !offRoute) || (asked && active.rerouteReason === "stale-refresh" && !offRoute);
    // Asked for now: what was in flight was for the old choice.
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    // With no signal it isn't re-routing, so it doesn't say so (it still
    // tries, every 10 s, in case the phone's network state is behind).
    const canReroute = mayAnnounceReroute(linkRef.current.link);
    if (!quiet && canReroute) setRerouting(true);
    // A quiet refresh keeps going without a word; a real re-route says "New route…" with its first turn.
    replanQuiet.current = quiet;
    if (voiceOn && !quiet && canReroute) {
      // Short, and the new route's first prompt waits for it to finish.
      say("Re-routing.");
      recorder.event({ type: "speech", text: "Re-routing." });
    }
    const current = () => inFlight.current === controller && !controller.signal.aborted;
    // Field-test recording: why, how long, how it went, and the route before and after.
    const startedAt = Date.now();
    const trigger = back && !asked ? "signal-back" : asked ? (active.rerouteReason ?? "reroute-now") : "auto";
    const routeKind = (k: string, police: boolean) => (active.follow ? "follow" : k === "police" && police ? "police" : "standard");
    const kindBefore = routeKind(active.kind, "restrictions" in active.route);
    let kindAfter = kindBefore;
    const swapIn = (plan: RoutePlan, stage?: "checking" | "done") => {
      if (!current()) return;
      setRerouting(false);
      kindAfter = routeKind(active.kind, !!plan.police);
      replan(plan, stage);
    };
    const from = routeOrigin(fix);
    // Follow-in re-routes back onto the colleague's track, not to a fresh route.
    // A standard route only needs the quick request. A blue-light one swaps
    // in the quick standard route at once, then the blue-light one if any.
    const work: Promise<void> = active.follow
      ? fetchFollow(from, active.follow.track, vehicle, roads, controller.signal).then((f) =>
          swapIn({ standard: f.route, police: f.route }),
        )
      : active.kind === "standard"
        ? fetchRoutes(from, active.destination, vehicle, controller.signal, true, roads).then((plan) => swapIn(plan))
        : policeReroute(
            (standardOnly) => fetchRoutes(from, active.destination, vehicle, controller.signal, standardOnly, roads),
            swapIn,
            () => !current(),
          );
    work
      .then(() => {
        if (!current()) return;
        setFailed(null);
        onLink({ type: "answer" });
        last.current = { at: Date.now(), ok: true };
        recorder.event({ type: "reroute", trigger, startedAt, ms: Date.now() - startedAt, outcome: "ok", kindBefore, kindAfter });
      })
      .catch((err: unknown) => {
        if (!current()) return;
        const failure = rerouteFailure(err);
        setFailed(failure);
        onLink({ type: "failed", failure });
        last.current = { at: Date.now(), ok: false };
        recorder.event({
          type: "reroute",
          trigger,
          startedAt,
          ms: Date.now() - startedAt,
          outcome: failure ?? "error",
          kindBefore,
          kindAfter: kindBefore,
        });
      })
      .finally(() => {
        if (inFlight.current !== controller) return;
        inFlight.current = null;
        setRerouting(false);
      });
  }, [active, fix, offRoute, replan, vehicle, roads, voiceOn, reconnected, onLink]);
  useEffect(() => () => inFlight.current?.abort(), []);

  // Opt-in learning: time each road of this route while on it. Only way IDs
  // and seconds are kept, on the phone, and sent hours later (learning/queue.ts).
  const timing = useRef<Timing>({ prepared: null, obs: [] });
  useEffect(() => {
    if (!learning || demoDrive || !prepared) return;
    if (timing.current.prepared !== prepared) timing.current = flushTiming(timing.current, prepared);
    if (offRoute) timing.current = flushTiming(timing.current, null);
    else if (progress && fix) timing.current.obs.push({ along: progress.along, at: fix.timestamp });
  }, [learning, demoDrive, prepared, progress, offRoute, fix]);
  useEffect(() => () => void flushTiming(timing.current, null), []);

  const end = () => {
    const reason = progress?.arrived ? "arrived" : "end";
    recorder.end(reason);
    stop(reason);
    // Opened straight from its address (web), there's nothing to go back to.
    if (router.canGoBack()) router.back();
    else router.replace("/search");
  };

  // Quick actions: one tap each, no second End tap needed.
  const [sheet, setSheet] = useState(false);
  // "Flag route": noted on the phone, sent after END (Search offers it), so
  // nothing takes the crew out of navigation mid-drive.
  const [flagged, setFlagged] = useState(false);
  useEffect(() => {
    if (!flagged) return;
    const t = setTimeout(() => setFlagged(false), 4000);
    return () => clearTimeout(t);
  }, [flagged]);
  // Field test: one-tap marks while recording ("Wrong instruction", …).
  const { recording } = useRecorder();
  const [marking, setMarking] = useState(false);
  const [marked, setMarked] = useState(false);
  // How much of the map's top the floating turn card covers.
  const [turnHeight, setTurnHeight] = useState(180);
  const newDestination = () => {
    setSheet(false);
    recorder.end("new-destination");
    stop("new-destination");
    // Back to Search, wherever navigation was started from (follow-in starts on Session).
    if (router.canGoBack()) router.back();
    router.navigate("/search");
  };

  // Spoken directions, so the crew can keep their eyes on the road.
  // Remembered between routes (and set on Session), so a muted app stays muted.
  const toggleVoice = () => {
    setVoice(!voiceOn);
    if (voiceOn) {
      hush();
      return;
    }
    // Turned on mid-route: say the next turn straight away. Useful, and on an
    // iPhone in Safari it's what lets speech play at all: Safari only speaks
    // after speaking in answer to a tap (9 Nov drive: voice turned on after
    // GO stayed silent for the rest of the route).
    const next = card?.next;
    say(
      next ? speakable(instructionWithPlace(next, active?.destination.title)).replace(/\.?$/, ".") : "Voice on.",
      "urgent",
      next ? actionClips(next) : ["voice-on"],
    );
  };
  // Calls come earlier when faster. Changes with each fix, as progress does.
  const speedMs = lastFix?.speed ?? null;
  // Every GO starts clean: anything still queued or being said from before (a
  // route popup, the last route) is dropped first. Declared before the
  // callouts' effect so it runs first: run after, it cancelled the opening
  // prompt and first turn it had just started (review, 27 Dec 2026). An EMER
  // that's sounding is left to finish. The recorder hears what the phone
  // actually did with each prompt.
  useEffect(() => {
    clearRoutine();
    onSpeech((state, text, by) => recorder.event({ type: "speech-state", state, text, path: by.path, voice: by.voice }));
    return () => {
      onSpeech(null);
      clearRoutine();
    };
  }, []);
  const said = useRef<{ route: unknown; keys: Set<string>; routes: number }>({
    route: null,
    keys: new Set(),
    routes: 0,
  });
  useEffect(() => {
    if (!progress || !prepared || offRoute) return;
    // A new route (after a re-route) starts its callouts afresh.
    if (said.current.route !== prepared) {
      const first = said.current.routes === 0;
      // A quiet refresh mid-drive doesn't start again with "Head along…".
      said.current = {
        route: prepared,
        keys: new Set(!first && replanQuiet.current ? ["start"] : []),
        routes: said.current.routes + 1,
      };
    }
    const callout = nextCallout(progress, said.current.keys, active?.destination.title, {
      rerouted: said.current.routes > 1,
      // Faster, the calls come earlier: seconds ahead, not a fixed distance.
      speedMs,
    });
    if (!callout) return;
    said.current.keys.add(callout.key);
    callout.covers?.forEach((k) => said.current.keys.add(k));
    if (voiceOn) {
      say(callout.text, callout.priority, callout.clips);
      recorder.event({ type: "speech", text: callout.text });
    }
  }, [progress, prepared, offRoute, voiceOn, active?.destination.title, speedMs]);

  // The next turn repeated under the map for the first seconds after GO (and
  // close to each turn), in case a notification covers the card at the top.
  const [justStarted, setJustStarted] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setJustStarted(false), REPEAT_AFTER_GO_MS);
    return () => clearTimeout(t);
  }, []);
  const [focusTip, setFocusTip] = useState(() => store.getSetting("focusTipSeen") !== "1");
  const closeFocusTip = () => {
    store.setSetting("focusTipSeen", "1");
    setFocusTip(false);
  };

  // Ending takes a second tap, so a bump on the way doesn't drop the route.
  const [confirmEnd, setConfirmEnd] = useState(false);
  // When END was armed, read by the tap itself. On the live app at an
  // iPhone-sized screen one tap could arrive twice (26 Nov store-screenshot
  // runs): a second press this soon after arming is that same tap, ignored,
  // so it takes two real taps; any later press within the 5 s ends the route.
  const armedAt = useRef<number | null>(null);
  const ending = useRef(false);
  const touching = useRef(false);
  /** One END tap: the first arms it, a second (not the same tap arriving twice) ends the route. */
  const endTap = () => {
    const later = () => {
      if (ending.current) return;
      // Once this tap is over: ended at once, the rest of the tap landed on
      // what was under the finger next, the Pursuit tab.
      ending.current = true;
      setTimeout(end, TAP_DONE_MS);
    };
    if (progress?.arrived) return later();
    const since = armedAt.current === null ? null : Date.now() - armedAt.current;
    if (since === null) {
      armedAt.current = Date.now();
      setConfirmEnd(true);
    } else if (since >= SAME_TAP_MS) later();
  };
  useEffect(() => {
    if (!confirmEnd) armedAt.current = null;
    if (!confirmEnd) return;
    // Long enough to look back at the road and still tap again (30 Oct test).
    const t = setTimeout(() => setConfirmEnd(false), 5000);
    return () => clearTimeout(t);
  }, [confirmEnd]);


  if (!active || !prepared) {
    return (
      <View style={[styles.screen, styles.empty]}>
        {resumable && !active ? (
          <>
            <Text style={styles.emptyText}>The app was closed during a route.</Text>
            <Pressable accessibilityRole="button" onPress={resume} style={styles.resumeButton}>
              <Text style={styles.resumeText} numberOfLines={2}>
                Resume route to {resumable.destination.title}
              </Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={dismissResume} hitSlop={12}>
              <Text style={styles.emptyText}>Not now</Text>
            </Pressable>
          </>
        ) : (
          <Text style={styles.emptyText}>No route chosen.</Text>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/search"))}
          style={styles.backButton}
        >
          <Text style={styles.backText}>Back</Text>
        </Pressable>
      </View>
    );
  }

  const isPolice = "restrictions" in active.route;
  const routeColor = isPolice ? colors.amber : colors.blue;
  // The route always in solid blue with a white edge: easy to see on any map.
  const routes: MapRoute[] = [{ id: "nav", shape: active.route.shape, color: colors.blue }];
  const destination: [number, number] = [active.destination.lng, active.destination.lat];
  const restrictions = "restrictions" in active.route ? restrictionPoints(active.route) : [];

  const offRouteMsg = offRouteText(failed, RETRY_AFTER_FAILURE_MS / 1000, reroutingFor);
  // The off-route panel also shows while a re-route asked for on the line is worked out.
  const showOff = offRoute || rerouting;
  // On the route, the arrow is drawn on the route line (GPS a few metres to the
  // side put it on the pavement or the buildings); off it, where GPS says. Within
  // less than the off-route distance, so a missed turn shows within a few seconds.
  const snapTo =
    progress && !showOff && !progress.arrived && progress.offRouteBy <= SNAP_DRAW_M
      ? pointAlong(prepared, progress.along)
      : null;
  const banner = linkBanner(linkState.link);
  // Off the line with no signal: no new route is coming, so show the way back.
  const back =
    offRoute && linkState.link === "no-signal" && fix
      ? wayBack(fix, facing, active.route.shape, active.destination)
      : null;
  const turnPanel = (
    <View style={[styles.turn, showOff && styles.turnOff]}>
      {!card ? (
        <Text style={styles.instruction}>Waiting for GPS…</Text>
      ) : card.arrived ? (
        <>
          <Text style={styles.distance}>⚑ Arrived</Text>
          <Text style={styles.instruction}>{active.destination.title}</Text>
          {arrivalSide(active.route.maneuvers) && (
            <Text style={styles.then}>On the {arrivalSide(active.route.maneuvers)}</Text>
          )}
          {blockNote && <Text style={styles.blockNote}>✎ {blockNote}</Text>}
        </>
      ) : back ? (
        <View accessibilityRole="alert">
          <Text style={[styles.instruction, styles.noSignal]}>No signal: head back to the route</Text>
          <View style={styles.turnRow}>
            <Text style={[styles.arrow, { transform: [{ rotate: `${back.toRouteTurn}deg` }] }]}>↑</Text>
            <Text style={styles.distance}>{formatDistance(back.toRouteM)}</Text>
          </View>
          <View style={styles.turnRow}>
            <Text style={[styles.smallArrow, { transform: [{ rotate: `${back.toDestinationTurn}deg` }] }]}>↑</Text>
            <Text style={styles.then}>
              Destination {formatDistance(back.toDestinationM)}
              {back.fromNorth ? " · arrows point from north" : ""}
            </Text>
          </View>
        </View>
      ) : showOff ? (
        <View accessibilityRole={failed ? "alert" : undefined}>
          <Text style={[styles.distance, failed === "no-signal" && styles.noSignal]}>
            {offRoute ? offRouteMsg.title : "Re-routing"}
          </Text>
          <Text style={styles.instruction}>{offRouteMsg.detail}</Text>
        </View>
      ) : (
        <>
          <View style={styles.turnRow}>
            <Text style={[styles.arrow, compact && styles.arrowCompact]}>{maneuverArrow(card.next?.type ?? 4)}</Text>
            <Text style={[styles.distance, compact && styles.distanceCompact]}>
              {/* At the junction "0 yd" read like a fault: say it's now. */}
              {card.distanceToNextM < 15 ? "Now" : formatDistance(card.distanceToNextM)}
            </Text>
          </View>
          <Text style={[styles.instruction, compact && styles.instructionCompact]} numberOfLines={compact ? 2 : 3}>
            {card.next
              ? briefInstruction(instructionWithPlace(card.next, active.destination.title))
              : "Continue to your destination."}
          </Text>
          {card.after && (
            <Text style={styles.then} numberOfLines={compact ? 1 : 2}>
              Then {maneuverArrow(card.after.type)}{" "}
              {thenText(card.after, instructionWithPlace(card.after, active.destination.title), card.next?.streetNames)}
            </Text>
          )}
        </>
      )}
      {active.note && <Text style={styles.note}>{active.note}</Text>}
      <DestinationCautions point={active.destination} />
      {active.destination.teamNote && (
        <Text style={styles.teamNote} numberOfLines={2} accessibilityLabel={`Team message: ${active.destination.teamNote}`}>
          ✉ {active.destination.teamNote}
        </Text>
      )}
      {flagged && (
        <Text accessibilityRole="alert" style={styles.linkBanner}>
          Route flagged. Send it after you end, from Search.
        </Text>
      )}
      {banner && !back && (
        <Text accessibilityRole="alert" style={styles.linkBanner}>
          {banner}
        </Text>
      )}
    </View>
  );

  const routeBadge = (
    <Text style={[styles.badge, narrow && styles.badgeUnder, { color: routeColor, borderColor: routeColor }]}>
      {isPolice
        ? `BLUE LIGHT · ${"restrictions" in active.route ? active.route.restrictions.length : 0}`
        : "STANDARD"}
    </Text>
  );
  // Two rows, so nothing has to squeeze: arrival time and road, then the buttons.
  const etaPanel = (
    <View style={[styles.bottom, { paddingBottom: insets.bottom + 10 }]}>
      {/* Near the thumb in portrait; sideways the turn card is just above it, so it's left out
          (on a small phone on its side it pushed the turn itself out of sight, 17 Nov). */}
      {!landscape && card?.next && !card.arrived && !showOff && repeatTurn(justStarted, card.distanceToNextM) && (
        <View style={styles.repeat} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={styles.repeatArrow}>{maneuverArrow(card.next.type)}</Text>
          <Text style={styles.repeatDistance}>
            {card.distanceToNextM < 15 ? "Now" : formatDistance(card.distanceToNextM)}
          </Text>
          <Text style={styles.repeatRoad} numberOfLines={1}>
            {thenText(card.next, instructionWithPlace(card.next, active.destination.title))}
          </Text>
          {!voiceOn && <Text style={styles.repeatMuted}>Voice off</Text>}
        </View>
      )}
      {/* The one-off tip waits for portrait: sideways there's no room for it. */}
      {focusTip && !landscape && (
        <View style={styles.focusTip}>
          <Text style={styles.focusTipText}>
            {Platform.OS === "android"
              ? "Tip: turn on Do Not Disturb (or Driving mode) so notifications don’t cover your directions."
              : "Tip: turn on Driving Focus (Control Centre → Focus) so notifications don’t cover your directions."}
          </Text>
          <Pressable accessibilityRole="button" onPress={closeFocusTip} hitSlop={10} style={styles.focusTipOk}>
            <Text style={styles.focusTipOkText}>OK</Text>
          </Pressable>
        </View>
      )}
      <View style={styles.etaRow}>
        <Text style={styles.etaClock} numberOfLines={1}>
          {card
            ? new Date((progress ? track.fixAt : openedAt) + card.remainingS * 1000).toLocaleTimeString("en-GB", {
                hour: "2-digit",
                minute: "2-digit",
              })
            : "—"}
        </Text>
        <View style={styles.eta}>
          <Text style={styles.etaMeta} numberOfLines={1}>
            {card ? `${formatMinutes(card.remainingS)} · ${formatDistance(card.remainingM)}` : ""}
          </Text>
          <Text style={styles.road} numberOfLines={narrow ? 1 : 2}>
            On {(card && roadLabel(card.current.streetNames)) ?? "—"}
          </Text>
          {narrow && routeBadge}
          {/* The crew's note on the block, as they get close. */}
          {blockNote && card && !card.arrived && card.remainingM < NOTE_WITHIN_M && (
            <Text style={styles.blockNote} numberOfLines={2}>
              ✎ {blockNote}
            </Text>
          )}
        </View>
        {!narrow && routeBadge}
      </View>
      <View style={styles.buttons}>
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: voiceOn }}
          aria-checked={voiceOn}
          accessibilityLabel="Spoken directions"
          onPress={toggleVoice}
          hitSlop={8}
          style={[styles.voiceButton, !voiceOn && styles.voiceOff]}
        >
          <Text style={styles.voiceText}>{voiceOn ? "🔊" : "🔇"}</Text>
        </Pressable>
        {recording && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Mark this spot for the field test"
            onPress={() => setMarking(true)}
            style={[styles.routeButton, styles.markButton]}
          >
            <Text style={[styles.routeText, styles.markText]}>{marked ? "✓" : "Mark"}</Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Route options"
          onPress={() => setSheet(true)}
          style={styles.routeButton}
        >
          <Text style={styles.routeText}>Route</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={confirmEnd ? "Tap again to end navigation" : "End navigation"}
          accessibilityHint="Tap twice to end navigation"
          // On touch-down, not release: on the live app a press was lost when the
          // screen redrew or re-routed before the finger lifted, so END's second
          // tap often did nothing (store-screenshot runs, 26 Nov).
          onPressIn={() => {
            touching.current = true;
            endTap();
          }}
          onPressOut={() => {
            // After this touch's own onPress, which comes straight after.
            setTimeout(() => (touching.current = false), 0);
          }}
          // A screen reader activates with onPress alone (no touch-down): the
          // same. A touch's own release never counts: held over a second, it
          // used to be taken as the confirming tap (review, 27 Dec 2026).
          onPress={() => {
            if (!touching.current) endTap();
          }}
          style={[styles.endButton, confirmEnd && styles.endConfirm]}
        >
          <Text style={styles.endText}>{confirmEnd ? "Tap to end" : "End"}</Text>
        </Pressable>
      </View>
    </View>
  );

  // GPS warnings float on the map just under the turn card: never over it, never moving it (3 Nov).
  const gpsFloat = (
    <View style={[styles.gpsFloat, { top: landscape ? 8 : turnHeight }]} pointerEvents="box-none">
      <GpsStatus onRoute />
      {/* A team message mid-route: Route here ends this route and plans the new one. */}
      <TeamMessageCard
        onRoute={(m) => {
          recorder.end("new-destination");
          stop("new-destination");
          if (router.canGoBack()) router.back();
          routeToMessage(m);
        }}
      />
    </View>
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}>
      {landscape ? (
        <View style={styles.row}>
          <View style={styles.landscapeSide}>
            {/* The next turn and the turns after it scroll if a phone on its side is too short;
                arrival time, Route and End stay put below. */}
            <ScrollView style={{ flex: 1 }}>
              {turnPanel}
              <View style={styles.ahead}>
                {prepared && progress && !progress.arrived && !showOff && !back
                  ? comingUp(prepared, progress).map(({ maneuver, inM }) => (
                      <View key={maneuver.beginShapeIndex} style={styles.aheadRow}>
                        <Text style={styles.aheadArrow}>{maneuverArrow(maneuver.type)}</Text>
                        <Text style={styles.aheadText} numberOfLines={2}>
                          {upcomingInstruction(maneuver)}
                        </Text>
                        <Text style={styles.aheadDistance}>{formatDistance(inM)}</Text>
                      </View>
                    ))
                  : null}
              </View>
            </ScrollView>
            {etaPanel}
          </View>
          <View style={styles.map}>
            <LiveMap
              snapTo={snapTo}
              lookAhead
              team={teamMap}
              view={mapView}
              viewControl
              zoomControl
              autoZoom
              roadNames
              houseNumbers={false}
              doorNumbers={stopped}
              destinationNumber={doorNumberOf(active.destination.title)}
              vehicleArrow
              followZoom={16.5}
              routes={routes}
              destination={destination}
              restrictions={restrictions}
              labels={blockLabels}
              compact
            />
            {gpsFloat}
          </View>
        </View>
      ) : (
        <>
          {/* The map fills the screen; the next turn floats over its top. */}
          <View style={styles.map}>
            <LiveMap
              snapTo={snapTo}
              lookAhead
              overlayTop={turnHeight}
              overlayBottom={18}
              team={teamMap}
              view={mapView}
              viewControl
              zoomControl
              autoZoom
              roadNames
              houseNumbers={false}
              doorNumbers={stopped}
              destinationNumber={doorNumberOf(active.destination.title)}
              vehicleArrow
              followZoom={16.5}
              routes={routes}
              destination={destination}
              restrictions={restrictions}
              labels={blockLabels}
              compact
            />
            <View
              style={styles.turnFloat}
              pointerEvents="box-none"
              onLayout={(e) => setTurnHeight(e.nativeEvent.layout.height + 8)}
            >
              {turnPanel}
            </View>
            {gpsFloat}
          </View>
          {etaPanel}
        </>
      )}
      {marking && (
        <MarkSheet
          bottomInset={insets.bottom}
          onClose={() => setMarking(false)}
          onMark={(tag) => {
            setMarking(false);
            if (recorder.mark(tag)) {
              setMarked(true);
              setTimeout(() => setMarked(false), 1500);
            }
          }}
        />
      )}
      {sheet && (
        <RouteSheet
          kind={active.kind}
          blueLightOn={policeRoutes}
          onClose={() => setSheet(false)}
          onNewDestination={newDestination}
          onSwitch={(kind) => {
            setSheet(false);
            rerouteNow(kind);
          }}
          onRerouteNow={() => {
            setSheet(false);
            rerouteNow();
          }}
          destination={active.destination}
          onFlag={() => {
            setSheet(false);
            const r = active.route;
            flagRoute({
              kind: active.kind,
              vehicle,
              roads,
              mapLook,
              distanceM: r.distanceM,
              durationS: r.durationS,
              restrictions: "restrictions" in r ? r.restrictions.length : undefined,
            });
            setFlagged(true);
          }}
          bottomInset={insets.bottom}
        />
      )}
    </View>
  );
}

/** Field-test marks: one tap saves the time and place; a note can be added later on the Log. */
function MarkSheet({
  onMark,
  onClose,
  bottomInset,
}: {
  onMark: (tag: MarkTag) => void;
  onClose: () => void;
  bottomInset: number;
}) {
  const styles = useTextStyles(baseStyles);
  return (
    <View style={styles.sheetBackdrop}>
      <Pressable style={{ flex: 1 }} accessibilityLabel="Close marks" onPress={onClose} />
      <View style={[styles.sheet, { paddingBottom: bottomInset + 16 }]}>
        <View style={styles.markGrid}>
          {MARKS.map((m) => (
            <Pressable
              key={m.tag}
              accessibilityRole="button"
              onPress={() => onMark(m.tag)}
              style={({ pressed }) => [styles.sheetButton, styles.markOption, pressed && { opacity: 0.8 }]}
            >
              <Text style={styles.sheetText}>{m.label}</Text>
            </Pressable>
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={onClose}
          style={({ pressed }) => [styles.sheetButton, styles.sheetCancel, pressed && { opacity: 0.8 }]}
        >
          <Text style={styles.sheetText}>Cancel</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** The quick actions behind the Route button, each one big and one tap. */
function RouteSheet({
  kind,
  blueLightOn,
  onClose,
  onNewDestination,
  onSwitch,
  onRerouteNow,
  destination,
  onFlag,
  bottomInset,
}: {
  kind: RouteKind;
  blueLightOn: boolean;
  onClose: () => void;
  onNewDestination: () => void;
  onSwitch: (kind: "standard" | "police") => void;
  onRerouteNow: () => void;
  destination: { lat: number; lng: number };
  onFlag: () => void;
  bottomInset: number;
}) {
  const styles = useTextStyles(baseStyles);
  const action = (label: string, onPress: () => void, style?: object) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.sheetButton, style, pressed && { opacity: 0.8 }]}
    >
      <Text style={styles.sheetText}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={styles.sheetBackdrop}>
      <Pressable style={{ flex: 1 }} accessibilityLabel="Close route options" onPress={onClose} />
      <View style={[styles.sheet, { paddingBottom: bottomInset + 16 }]}>
        {action("New destination", onNewDestination)}
        {/* Follow-in keeps to the colleague's way in, so there's nothing to switch to. */}
        {kind === "police" && action("Switch to standard", () => onSwitch("standard"))}
        {kind === "standard" && blueLightOn && action("Switch to blue light", () => onSwitch("police"))}
        {/* Handing over to another app leaves this navigation running underneath. */}
        <ExternalLinks lat={destination.lat} lng={destination.lng} onOpen={onClose} />
        {/* One tap, and navigation carries on: it's sent after END, from Search. */}
        {action("Flag route", onFlag)}
        {/* Nearest the thumb: the one most needed in a hurry. */}
        {action("Re-route now", onRerouteNow)}
        {action("Cancel", onClose, styles.sheetCancel)}
      </View>
    </View>
  );
}

/** The block note shows from this close to the destination. */
const NOTE_WITHIN_M = 500;

const baseStyles = StyleSheet.create({
  ahead: { paddingHorizontal: 16, paddingVertical: 8, gap: 10 },
  aheadRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  aheadArrow: { width: 28, color: colors.muted, fontSize: 22, fontWeight: "700", textAlign: "center" },
  aheadText: { flex: 1, color: colors.fg, fontFamily: fonts.body, fontSize: 16, lineHeight: 21 },
  aheadDistance: { color: colors.muted, fontFamily: fonts.bodyMedium, fontSize: 15 },
  blockNote: { color: colors.amber, fontFamily: fonts.bodySemiBold, fontSize: 16, lineHeight: 21 },
  screen: { flex: 1, backgroundColor: colors.bg },
  empty: { alignItems: "center", justifyContent: "center", gap: 16 },
  emptyText: { color: colors.muted, fontFamily: fonts.body, fontSize: 16, textAlign: "center" },
  resumeButton: {
    backgroundColor: colors.amber,
    borderRadius: 10,
    minHeight: 64,
    paddingHorizontal: 20,
    justifyContent: "center",
    alignItems: "center",
    alignSelf: "stretch",
    marginHorizontal: 24,
  },
  resumeText: { color: "#1a1200", fontFamily: fonts.displayBold, fontSize: 20, textAlign: "center" },
  // Not END's style: in this column END's flex: 1 drew a tall, thin red bar (PM, 28 Nov).
  backButton: {
    borderColor: colors.muted,
    borderWidth: 1,
    borderRadius: 10,
    minHeight: 52,
    minWidth: 160,
    paddingHorizontal: 24,
    justifyContent: "center",
    alignItems: "center",
  },
  backText: { color: colors.fg, fontFamily: fonts.displayBold, fontSize: 18, letterSpacing: 1, textTransform: "uppercase" },
  row: { flex: 1, flexDirection: "row" },
  landscapeSide: { width: "42%", borderRightColor: colors.line, borderRightWidth: StyleSheet.hairlineWidth },
  map: { flex: 1 },
  turn: {
    backgroundColor: colors.panel,
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 4,
    borderRadius: 16,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  turnFloat: { position: "absolute", top: 8, left: 8, right: 8 },
  turnOff: { backgroundColor: "#2a1d0a" },
  turnRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  arrow: { color: colors.amber, fontSize: 56, lineHeight: 64, fontWeight: "700" },
  arrowCompact: { fontSize: 42, lineHeight: 48 },
  distance: {
    color: colors.fg,
    fontFamily: fonts.displayBold,
    fontSize: 52,
    lineHeight: 58,
    fontVariant: ["tabular-nums"],
  },
  distanceCompact: { fontSize: 42, lineHeight: 48 },
  noSignal: { color: colors.amber },
  smallArrow: { color: colors.amber, fontSize: 26, fontWeight: "700" },
  linkBanner: {
    color: colors.bg,
    backgroundColor: colors.amber,
    fontFamily: fonts.displaySemiBold,
    fontSize: 17,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    marginTop: 6,
    overflow: "hidden",
  },
  instruction: { color: colors.fg, fontFamily: fonts.displaySemiBold, fontSize: 26, lineHeight: 30 },
  instructionCompact: { fontSize: 22, lineHeight: 26 },
  // Text colour, not muted grey: grey was the weakest line on light screens (30 Oct).
  then: { color: colors.fg, fontFamily: fonts.bodyMedium, fontSize: 15 },
  note: { color: colors.amber, fontFamily: fonts.body, fontSize: 14, marginTop: 4 },
  teamNote: { color: colors.blue, fontFamily: fonts.bodySemiBold, fontSize: 16, marginTop: 4 },
  repeat: { flexDirection: "row", alignItems: "center", gap: 10 },
  repeatArrow: { color: colors.amber, fontFamily: fonts.displayBold, fontSize: 30 },
  repeatDistance: { color: colors.fg, fontFamily: fonts.displayBold, fontSize: 24 },
  repeatRoad: { flex: 1, color: colors.fg, fontFamily: fonts.bodySemiBold, fontSize: 18 },
  repeatMuted: { color: colors.amber, fontFamily: fonts.bodySemiBold, fontSize: 13 },
  focusTip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  focusTipText: { flex: 1, color: colors.muted, fontFamily: fonts.body, fontSize: 13, lineHeight: 18 },
  focusTipOk: { minWidth: 48, minHeight: 40, alignItems: "center", justifyContent: "center" },
  focusTipOkText: { color: colors.blue, fontFamily: fonts.bodySemiBold, fontSize: 16 },
  gpsFloat: { position: "absolute", left: 8, right: 64, gap: 8 },
  bottom: {
    paddingHorizontal: 12,
    paddingTop: 8,
    gap: 8,
    backgroundColor: colors.bg,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    marginTop: -18,
  },
  etaRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  eta: { flex: 1, minWidth: 0 },
  etaClock: {
    color: colors.fg,
    fontFamily: fonts.displayBold,
    fontSize: 36,
    lineHeight: 40,
    fontVariant: ["tabular-nums"],
  },
  etaMeta: { color: colors.muted, fontFamily: fonts.body, fontSize: 14 },
  road: { color: colors.fg, fontFamily: fonts.bodyMedium, fontSize: 15 },
  badge: {
    fontFamily: fonts.mono,
    fontSize: 11,
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  badgeUnder: { alignSelf: "flex-start", marginTop: 4 },
  buttons: { flexDirection: "row", gap: 8, alignItems: "stretch" },
  voiceButton: {
    width: 56,
    minHeight: 52,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: "center",
    justifyContent: "center",
  },
  voiceOff: { borderColor: colors.warn },
  voiceText: { fontSize: 24 },
  endButton: {
    flex: 1,
    backgroundColor: colors.warn,
    borderRadius: 10,
    minHeight: 52,
    justifyContent: "center",
    alignItems: "center",
  },
  routeButton: {
    flex: 1,
    minHeight: 52,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.line,
    justifyContent: "center",
    alignItems: "center",
  },
  routeText: {
    color: colors.fg,
    fontFamily: fonts.displayBold,
    fontSize: 18,
    letterSpacing: 1,
    textTransform: "uppercase",
  },
  sheetBackdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(0,0,0,0.55)" },
  sheet: {
    backgroundColor: colors.panel,
    borderTopColor: colors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 16,
    gap: 10,
  },
  sheetButton: {
    minHeight: 56,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.blue,
    justifyContent: "center",
    alignItems: "center",
  },
  sheetCancel: { borderColor: colors.line },
  markButton: { flex: 0, minWidth: 72, minHeight: 56, borderColor: "#e5484d" },
  markText: { color: "#ff8a8d" },
  markGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  markOption: { flexBasis: "47%", flexGrow: 1, borderColor: "#e5484d", paddingHorizontal: 6 },
  sheetText: {
    color: colors.fg,
    fontFamily: fonts.displayBold,
    fontSize: 22,
    lineHeight: 26,
    // Big text may wrap a label onto two lines; it never clips.
    textAlign: "center",
    letterSpacing: 1,
    textTransform: "uppercase",
  },
  endConfirm: { backgroundColor: "#ff3b30" },
  endText: {
    color: "#ffffff",
    fontFamily: fonts.displayBold,
    fontSize: 18,
    letterSpacing: 1,
    textTransform: "uppercase",
  },
});
