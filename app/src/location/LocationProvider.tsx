import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";

import { DEMO_MODE } from "../config";
import { demoFixNow } from "../demo/demoDrive";
import { useSession } from "../session/SessionProvider";
import { onDrivingFix } from "./drivingService";
import { facing as facingFrom, isMoving } from "./facing";
import { checkLocation, watchCompass, watchLocation } from "./locationSource";
import { usePreciseWanted } from "./precision";
import { onTermsAccepted, termsAccepted } from "../legal/termsState";

export type LocationStatus =
  | "checking"
  | "granted"
  // Not granted yet, but the system will still show its prompt.
  | "needs-permission"
  // The officer said no; the system won't ask again, only Settings can fix it.
  | "denied"
  // Permission is fine but location services are switched off on the phone.
  | "services-off";

export interface Fix {
  lat: number;
  lng: number;
  /** Metres, or null if the phone didn't say. */
  accuracy: number | null;
  /** Metres per second from GPS, or null when unknown. Never negative. */
  speed: number | null;
  /** Degrees clockwise from true north (direction of travel), or null when unknown. */
  course: number | null;
  timestamp: number;
}

interface LocationState {
  status: LocationStatus;
  /** True when positions come from the demo drive, not the phone's GPS. */
  simulated: boolean;
  /** The most recent position, or null before the first fix. */
  fix: Fix | null;
  /**
   * Which way the vehicle is facing, degrees from true north: the direction
   * of travel, held when stopped, or the compass before it has moved. Null
   * when unknown. For the arrow on the maps (facing.ts).
   */
  facing: number | null;
  requestPermission: () => Promise<void>;
}

/** How often to look again while the phone's location is switched off and the app is open. */
const SERVICES_CHECK_MS = 5000;

const LocationContext = createContext<LocationState | null>(null);

/**
 * One GPS subscription for the whole app. The map, routing and pursuit mode
 * all read the same position, so journey times are always from where the
 * phone actually is.
 */
export function LocationProvider({ children }: { children: ReactNode }) {
  // The demo drive replaces GPS: always in demo builds, and when switched on
  // in the app (for store reviewers, or trying it away from London).
  const { demoDrive } = useSession();
  const simulated = DEMO_MODE || demoDrive;
  const [status, setStatus] = useState<LocationStatus>("checking");
  const [gpsFix, setGpsFix] = useState<Fix | null>(null);
  // The last direction of travel, kept when the vehicle stops.
  const [lastCourse, setLastCourse] = useState<number | null>(null);
  const [compass, setCompass] = useState<number | null>(null);
  // Fixes come from the app's watch and, while driving on Android, the
  // foreground service too: keep only ones newer than the last.
  const lastAt = useRef(0);
  const setFix = useCallback((f: Fix) => {
    if (f.timestamp <= lastAt.current) return;
    lastAt.current = f.timestamp;
    remember(f);
    setGpsFix(f);
    if (isMoving(f)) setLastCourse(f.course);
  }, []);
  const [demoFix, setDemoFix] = useState<Fix | null>(null);
  const subscription = useRef<(() => void) | null>(null);
  const asked = useRef(false);
  // Full-precision GPS only while navigating or in Pursuit (PM, item 13).
  // A change re-runs the permission effect below, which watches again at the new level.
  const precise = usePreciseWanted();

  const stopWatching = useCallback(() => {
    subscription.current?.();
    subscription.current = null;
  }, []);

  const startWatching = useCallback(async () => {
    if (subscription.current) return;
    subscription.current = await watchLocation(
      setFix,
      () => {
        stopWatching();
        setStatus("denied");
      },
      precise,
    );
  }, [stopWatching, setFix, precise]);


  const refresh = useCallback(
    async (ask: boolean) => {
      const next = await checkLocation(ask);
      setStatus(next);
      if (next === "granted") await startWatching();
      else stopWatching();
    },
    [startWatching, stopWatching],
  );

  useEffect(() => {
    if (!simulated) return;
    const tick = () => {
      const f = demoFixNow();
      remember(f);
      setDemoFix(f);
    };
    const timer = setInterval(tick, 1000);
    // At once, not a second later: Pursuit can ask for the road straight
    // away (PM desk test, 28 Nov: the limit sat at "—" after a reload).
    tick();
    return () => clearInterval(timer);
  }, [simulated]);

  useEffect(() => {
    if (simulated) return;
    // refresh() only sets state after awaiting the permission check, so this
    // subscribes to an external system rather than updating state in the effect.
    // Asks once a launch; when precision changes this runs again without asking.
    // Not before the terms are agreed to: the question would pop up over them.
    // Until then, only check (without asking), and ask the moment they're agreed.
    const mayAsk = termsAccepted();
    refresh(mayAsk && !asked.current).catch(() => setStatus("denied"));
    if (mayAsk) asked.current = true;
    const stopListening = onTermsAccepted(() => {
      if (asked.current) return;
      asked.current = true;
      refresh(true).catch(() => setStatus("denied"));
    });
    // Coming back from Settings is the usual way a denied permission gets
    // fixed, so check again whenever the app returns to the foreground.
    // In the background the app's own watch stops, saving battery; on
    // Android while navigating, the foreground service carries on instead.
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") refresh(false).catch(() => {});
      else if (next === "background") stopWatching();
    });
    return () => {
      appState.remove();
      stopListening();
      stopWatching();
    };
  }, [simulated, refresh, stopWatching]);

  // Location switched back on from the phone's quick settings, which doesn't
  // count as leaving the app: an EMER may be waiting for its position.
  useEffect(() => {
    if (simulated || status !== "services-off") return;
    const timer = setInterval(() => {
      if (AppState.currentState === "active") refresh(false).catch(() => {});
    }, SERVICES_CHECK_MS);
    return () => clearInterval(timer);
  }, [simulated, status, refresh]);

  // The compass, only while there's permission and no direction of travel
  // yet to go on: it costs battery, and once moving GPS says which way.
  const needCompass = !simulated && status === "granted" && lastCourse === null;
  useEffect(() => {
    if (!needCompass) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    // Whole degrees are plenty, and save a redraw for every flicker.
    watchCompass((deg) => setCompass(Math.round(deg) % 360)).then((s) => {
      if (cancelled) s();
      else stop = s;
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [needCompass]);

  useEffect(() => (simulated ? undefined : onDrivingFix(setFix)), [simulated, setFix]);

  const requestPermission = useCallback(() => refresh(true), [refresh]);

  const value = useMemo(
    () =>
      simulated
        ? { status: "granted" as const, simulated, fix: demoFix, facing: demoFix?.course ?? null, requestPermission }
        : { status, simulated, fix: gpsFix, facing: facingFrom(gpsFix, lastCourse, compass), requestPermission },
    [simulated, status, demoFix, gpsFix, lastCourse, compass, requestPermission],
  );

  return <LocationContext.Provider value={value}>{children}</LocationContext.Provider>;
}

/** The fix as a route origin, with its direction of travel when moving. */
// The last half-minute of fixes, in memory only: Pursuit starts from them, so
// its first request can already be matched to a road (30 Oct: ~5 s to show it).
const RECENT_MS = 30_000;
let recent: Fix[] = [];
function remember(f: Fix) {
  if (recent.at(-1)?.timestamp === f.timestamp) return;
  recent = [...recent.filter((r) => f.timestamp - r.timestamp <= RECENT_MS), f].slice(-10);
}

/** Fixes from the last 30 s, oldest first. */
export function recentFixes(now = Date.now()): Fix[] {
  return recent.filter((r) => now - r.timestamp <= RECENT_MS);
}

export function routeOrigin(fix: Fix): { lat: number; lng: number; heading?: number } {
  return isMoving(fix) ? { lat: fix.lat, lng: fix.lng, heading: Math.round(fix.course!) % 360 } : { lat: fix.lat, lng: fix.lng };
}

export function useLocation(): LocationState {
  const ctx = useContext(LocationContext);
  if (!ctx) throw new Error("useLocation must be used inside LocationProvider");
  return ctx;
}
