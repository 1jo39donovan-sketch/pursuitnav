// The route being driven, kept on the phone so it can be picked up again
// after the app is closed or reloaded mid-job (PM's desk test, 19 Nov: a
// reload showed "No route chosen" and the crew lost their route). Offered as
// one tap, "Resume route to …", never restarted silently; ended routes and
// old ones aren't offered.
import type { RoutePlan } from "../api/routes";
import type { Store } from "../storage/types";
import type { ActiveNavigation, RouteKind } from "./NavigationProvider";

const KEY = "resumeRoute";
/** A route older than this is from another job: not offered. */
export const RESUME_MAX_AGE_MS = 2 * 60 * 60_000;

export interface ResumableRoute {
  kind: RouteKind;
  /** The route being driven when the app closed (after any re-routes), not the first plan. */
  plan: RoutePlan;
  destination: ActiveNavigation["destination"];
  follow?: ActiveNavigation["follow"];
  /** When navigation to this destination was started, ms. */
  at: number;
  /** When the route in `plan` began (the start, or the last re-route), ms. */
  routeAt?: number;
}

export function saveResumable(store: Pick<Store, "setSetting">, route: ResumableRoute): void {
  try {
    store.setSetting(KEY, JSON.stringify(route));
  } catch {
    // Storage full or blocked: navigation carries on, it just can't be resumed.
  }
}

export function clearResumable(store: Pick<Store, "setSetting">): void {
  try {
    store.setSetting(KEY, "");
  } catch {
    // As above.
  }
}

/** The route to offer again, or null if there's none, it ended, or it's old. */
export function loadResumable(store: Pick<Store, "getSetting">, now = Date.now()): ResumableRoute | null {
  try {
    const raw = store.getSetting(KEY);
    if (!raw) return null;
    const r = JSON.parse(raw) as Partial<ResumableRoute>;
    const d = r.destination;
    if (
      !r.plan?.standard ||
      !d ||
      typeof d.lat !== "number" ||
      typeof d.lng !== "number" ||
      typeof d.title !== "string" ||
      (r.kind !== "standard" && r.kind !== "police" && r.kind !== "follow") ||
      typeof r.at !== "number" ||
      now - r.at > RESUME_MAX_AGE_MS ||
      r.at > now + 60_000
    )
      return null;
    return r as ResumableRoute;
  } catch {
    return null;
  }
}

/**
 * Picking a route up again: the same route, not a new plan (PM desk test,
 * 28 Nov: resuming re-planned from wherever the phone was and gave a longer
 * route). If the crew has left it while the app was closed, the usual
 * off-route check re-routes from there, as it would mid-drive.
 */
export function resumedNavigation(r: ResumableRoute, now = Date.now()) {
  return {
    kind: r.kind,
    plan: r.plan,
    destination: r.destination,
    ...(r.follow ? { follow: r.follow } : {}),
    startedAt: r.at,
    // Older saves have no routeAt: the route began when navigation did.
    routeAt: Math.min(r.routeAt ?? r.at, now),
  };
}
