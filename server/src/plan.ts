import {
  POLICE as TRACE,
  policeFor,
  standardFor,
  VEHICLES,
  type Costing,
  type RoadChoice,
  type VehicleType,
} from "./costing.js";
import { cumulativeDistances, pointAlong, type LngLat } from "./geo.js";
import { AbandonedError } from "./planContext.js";
import { detectRestrictions, type Restriction } from "./restrictions.js";
import {
  ValhallaError,
  waysOf,
  type PrivateAccess,
  type Route,
  type RouteRequest,
  type Router,
  type SizeLimits,
  type TraceEdge,
  type Waypoint,
} from "./valhalla.js";

export interface PlanOptions {
  minSavingSeconds: number;
  minSavingFraction: number;
  restrictionCheckBudget: number;
  /** Just the standard route, so the app can show it while the blue-light one is worked out. */
  standardOnly?: boolean;
  /** Prefer main roads (default) or any roads. */
  roads?: RoadChoice;
  /** The door itself, when the destination given is a point on its street (streetEnd.ts). */
  door?: LngLat;
}

export interface PoliceRoute extends Route {
  savingS: number;
  restrictions: Restriction[];
  /** False if not every stretch could be checked: the count is then "at least". */
  restrictionsComplete: boolean;
}

export type NoPoliceReason =
  /** Not enough quicker than the standard route to be worth the risk. */
  | "not-faster"
  /** Quicker, but no restriction could be found to explain why; not offered blind. */
  | "no-restrictions-found"
  /** Couldn't find a version that stays out of contraflow lanes. */
  | "wrong-way-unavoidable"
  /** Couldn't find a version that avoids limits the vehicle can't take. */
  | "vehicle-limit-unavoidable"
  /** Not looked for: the standard route was asked for on its own. */
  | "not-checked"
  /** The blue-light search failed; the standard route stands. */
  | "check-failed";

export interface Plan {
  standard: Route;
  police: PoliceRoute | null;
  noPoliceReason?: NoPoliceReason;
  /**
   * The destination (or start) is on a road closed to this vehicle at this
   * hour (Bank junction, buses only on weekdays): the routes end at the
   * nearest road they can use, up to END_LEEWAY_M away. The app says so.
   */
  endsNearby?: boolean;
  /**
   * There's no open road near the start or the destination either (the middle
   * of a School Street at 08:30): the standard route uses roads closed to cars
   * at this hour. The app says so.
   */
  usesClosedRoads?: boolean;
}

interface Along {
  /** A point in the middle of each edge, with its names. */
  mids: Array<{ point: LngLat; names: string[] }>;
  limits: SizeLimits[];
}

/** What's signed on each edge of a route, read at the middle of each. */
async function alongRoute(router: Router, shape: LngLat[], cumulative: number[], edges: TraceEdge[]): Promise<Along> {
  if (!router.sizeLimitsAt || edges.length === 0) return { mids: [], limits: [] };
  const mids = edges.map((e) => {
    const along = (cumulative[e.beginShapeIndex]! + cumulative[e.endShapeIndex]!) / 2;
    return { point: pointAlong(shape, cumulative, along).point, names: e.names };
  });
  return { mids, limits: await router.sizeLimitsAt(mids) };
}

function overOf({ mids, limits }: Along, vehicle: VehicleType) {
  const size = VEHICLES[vehicle];
  return mids.filter((_, k) => {
    const l = limits[k]!;
    return (
      (l.height !== undefined && l.height < size.height) ||
      (l.width !== undefined && l.width < size.width) ||
      (l.length !== undefined && l.length < size.length) ||
      (l.weight !== undefined && l.weight < size.weight)
    );
  });
}

/**
 * Roads on a route under a bridge too low, or over one too weak, for the
 * vehicle (or too narrow or short): a point in the middle of each.
 *
 * Read from the limits signed on each road rather than tested by routing,
 * because Valhalla lets a route start or end on a road the vehicle may not
 * use, and the police costing ignores these limits altogether.
 */
export async function overLimits(router: Router, shape: LngLat[], edges: TraceEdge[], vehicle: VehicleType) {
  return overOf(await alongRoute(router, shape, cumulativeDistances(shape), edges), vehicle);
}

interface PrivateFound extends PrivateAccess {
  /** Where to block it to find another way; absent when the route has to use it. */
  exclude?: LngLat;
}

/** How far past a gate to block the road beyond it, so a crossing road isn't blocked instead. */
const PAST_GATE_M = 5;

/**
 * Private roads and closed gates on a route. Valhalla only adds a time
 * penalty for them when routing for a departure time, so a long enough way
 * round loses to a short cut through a private estate or a locked gate.
 *
 * A private stretch the route starts or ends on is fine: the call is there.
 * Anything else is to be routed round, if there's another way.
 */
async function privateAlong(
  router: Router,
  shape: LngLat[],
  cumulative: number[],
  edges: TraceEdge[],
  along: Along,
): Promise<PrivateFound[]> {
  const n = along.limits.length;
  const isPrivate = (i: number) => !!along.limits[i]?.private;
  let lead = 0;
  while (lead < n && isPrivate(lead)) lead++;
  let trail = n;
  while (trail > lead && isPrivate(trail - 1)) trail--;
  const at = ([lng, lat]: LngLat) => ({ lat, lng });

  const found: PrivateFound[] = [];
  for (let i = lead; i < trail; i++) {
    if (!isPrivate(i) || (i > lead && isPrivate(i - 1))) continue; // one entry per run of private road
    const m = along.mids[i]!;
    const streets = m.names;
    found.push({
      kind: "private-road",
      description: `Private road${streets[0] ? `: ${streets[0]}` : ""}`,
      location: at(m.point),
      streets,
      exclude: m.point,
    });
  }

  // Barriers where one edge meets the next (not at the very start or end).
  const gates = edges.slice(0, -1).flatMap((e, j) => (e.endsAtBarrier ? [j] : []));
  if (gates.length && router.closedBarriersAt) {
    const closed = await router.closedBarriersAt(gates.map((j) => shape[edges[j]!.endShapeIndex]!));
    gates.forEach((j, k) => {
      if (!closed[k]) return;
      const beyond = edges[j + 1]!;
      const point = shape[edges[j]!.endShapeIndex]!;
      const from = cumulative[beyond.beginShapeIndex]!;
      const length = cumulative[beyond.endShapeIndex]! - from;
      const streets = beyond.names.length ? beyond.names : edges[j]!.names;
      // A gate into private road the route starts or ends on is the way in.
      const wayIn = j < lead || j + 1 >= trail;
      found.push({
        kind: "private-gate",
        description: `Private gate${streets[0] ? `: ${streets[0]}` : ""}`,
        location: at(point),
        streets,
        ...(wayIn ? {} : { exclude: pointAlong(shape, cumulative, from + Math.min(PAST_GATE_M, length / 2)).point }),
      });
    });
  }
  return found;
}

const noRoute = (err: unknown) => err instanceof ValhallaError && err.code === 442;

/**
 * Is there any way there at the moment? Throws "no route" (442) if not. Asked
 * before a full search that may have no answer: this quick one gives up in a
 * fraction of the second or more the full one takes, and that one runs twice,
 * with the closures and without (2 Jan 2027). Any other fault is left for the
 * full search to meet.
 */
async function checkWay(router: Router, req: RouteRequest): Promise<void> {
  try {
    await router.route({ ...req, distanceOnly: true });
  } catch (err) {
    if (err instanceof AbandonedError || noRoute(err)) throw err;
  }
}

/**
 * A route that keeps clear of limits the vehicle can't take, and of private
 * roads and gates when there's another way, rerouting if needed.
 */
export async function withinLimits(
  router: Router,
  costing: Costing,
  vehicle: VehicleType,
  from: Waypoint,
  to: Waypoint,
  exclude: LngLat[],
  first?: Route,
  /** Private roads and gates are kept, and the crew is told, rather than routed round. */
  keepPrivate = false,
): Promise<{ route: Route; edges: TraceEdge[] } | null> {
  // Private roads and gates to route round: dropped if there's no way without them.
  const avoidPrivate: LngLat[] = [];
  try {
    let route = first ?? (await router.route({ costing, from, to, exclude }));
    for (let attempt = 0; attempt <= MAX_REROUTES; attempt++) {
      // Traced with the permissive police costing so a road this vehicle
      // shouldn't use still matches, and can be found and avoided.
      const edges = await router.traceEdges(route.shape, TRACE);
      const cumulative = cumulativeDistances(route.shape);
      const along = await alongRoute(router, route.shape, cumulative, edges);
      const over = overOf(along, vehicle);
      const found = await privateAlong(router, route.shape, cumulative, edges, along);
      const avoid = keepPrivate ? [] : found.flatMap((f) => (f.exclude ? [f.exclude] : []));
      if (over.length === 0 && avoid.length === 0) {
        const privateAccess = found.map(({ exclude: _e, ...f }) => f);
        return { route: privateAccess.length ? { ...route, privateAccess } : route, edges };
      }
      exclude.push(...over.map((o) => o.point));
      avoidPrivate.push(...avoid);
      try {
        const round = { costing, from, to, exclude: [...exclude, ...avoidPrivate] };
        await checkWay(router, round);
        route = await router.route(round);
      } catch (err) {
        if (!noRoute(err) || avoidPrivate.length === 0) throw err;
        // The only way is through: keep it, and the crew is told.
        keepPrivate = true;
        avoidPrivate.length = 0;
        route = await router.route({ costing, from, to, exclude });
      }
    }
    // Out of tries. If private roads and gates were part of it (Belgravia has one
    // after another), keep them rather than show no route at all (2 Jan 2027).
    if (!keepPrivate && avoidPrivate.length) {
      return await withinLimits(router, costing, vehicle, from, to, exclude, undefined, true);
    }
    return null;
  } catch (err) {
    // No route at all once the unusable roads are excluded.
    if (noRoute(err)) return null;
    throw err;
  }
}

// Each pass excludes the wrong-way and too-small sections found so far. One
// is usually enough; a few more cover routes that find another.
const MAX_REROUTES = 4;

export async function planRoutes(
  router: Router,
  from: LngLat,
  to: LngLat,
  opts: PlanOptions,
  /** Direction of travel, so a moving car isn't sent on a U-turn first. */
  heading?: number,
  vehicle: VehicleType = "car",
): Promise<Plan> {
  const noWay = (err: unknown) => err instanceof ValhallaError && err.httpStatus < 500;
  try {
    return await planFrom(router, from, to, opts, heading, vehicle);
  } catch (err) {
    if (!noWay(err)) throw err;
  }
  const tries: (() => Promise<Plan>)[] = [];
  // Starting the way the car is facing can leave no way at all (GPS a few
  // metres onto a one-way side street, or on a junction): the crew saw "No
  // route found", then a route on Retry. Try again from the same point in any
  // direction before saying there's no route.
  if (heading !== undefined) tries.push(() => planFrom(router, from, to, opts, undefined, vehicle));
  // A point inside a park or an estate can snap to a little island of roads
  // that leads nowhere (Clapham Common, 3 Nov: 422). Snap both ends only to
  // roads well joined to the rest instead.
  tries.push(() => planFrom(router, from, to, opts, undefined, vehicle, WELL_JOINED));
  // Routes leave now, so a road closed at this hour counts as closed: a
  // search for Bank at midday on a weekday found no route at all (26 Nov).
  // Let either end be any road close by, so the route stops at the nearest
  // one open now, and say so.
  const nearby = async () => ({
    ...(await planFrom(router, from, to, opts, undefined, vehicle, undefined, [START_LEEWAY_M, END_LEEWAY_M])),
    endsNearby: true,
  });
  // A failed search is the slowest kind (it looks everywhere before giving
  // up), and Valhalla runs only a couple at once: three of them one after
  // another took longer than the phone waits ("Bank" area, 18:28 on a weekday,
  // 30 Nov). When the only thing in the way is a road closed at this hour, go
  // straight to the nearest open road.
  if (await closedAtThisHour(router, from, to, heading, vehicle, opts.roads, noWay)) {
    tries.unshift(nearby);
    // Further from an open road than that: about 1 London trip in 190 at 08:30
    // on a school day got "No route found" (2 Jan 2027). Go the way that's open
    // at other hours, and say so.
    tries.push(async () => ({
      ...(await planFrom(anyHour(router), from, to, { ...opts, standardOnly: true }, undefined, vehicle)),
      ...(opts.standardOnly ? {} : { noPoliceReason: "not-faster" as const }),
      usesClosedRoads: true,
    }));
  } else tries.push(nearby);
  for (const next of tries.slice(0, -1)) {
    try {
      return await next();
    } catch (err) {
      if (!noWay(err)) throw err;
    }
  }
  return tries.at(-1)!();
}

/** The same router with roads closed at this hour left open. */
function anyHour(router: Router): Router {
  return {
    route: (req) => router.route({ ...req, anyTime: true }),
    traceEdges: (shape, costing) => router.traceEdges(shape, costing),
    ...(router.sizeLimitsAt ? { sizeLimitsAt: (points) => router.sizeLimitsAt!(points) } : {}),
    ...(router.closedBarriersAt ? { closedBarriersAt: (points) => router.closedBarriersAt!(points) } : {}),
  };
}

/** There's a way there at some hour, just not now: one quick search with the timed restrictions ignored. */
async function closedAtThisHour(
  router: Router,
  from: LngLat,
  to: LngLat,
  heading: number | undefined,
  vehicle: VehicleType,
  roads: PlanOptions["roads"],
  noWay: (err: unknown) => boolean,
): Promise<boolean> {
  try {
    await router.route({
      costing: standardFor(vehicle, roads),
      from: { point: from, heading },
      to: { point: to },
      distanceOnly: true,
      anyTime: true,
    });
    return true;
  } catch (err) {
    if (noWay(err)) return false;
    throw err;
  }
}

/** How far from the car, and from the destination, a route may start or end when the exact point has no way now. */
const START_LEEWAY_M = 50;
const END_LEEWAY_M = 150;

/** Junctions a snapped road must reach on the retry: more than any island in a park or estate. */
const WELL_JOINED = 500;

async function planFrom(
  router: Router,
  from: LngLat,
  to: LngLat,
  opts: PlanOptions,
  heading: number | undefined,
  vehicle: VehicleType,
  reachability?: number,
  /** Metres of leeway at the start and the end (see START_LEEWAY_M). */
  leeway?: [number, number],
): Promise<Plan> {
  const STANDARD = standardFor(vehicle, opts.roads);
  const POLICE = policeFor(vehicle, opts.roads);
  const start = { point: from, heading, reachability, ...(leeway ? { radiusM: leeway[0] } : {}) };
  const end = { point: to, door: opts.door, reachability, ...(leeway ? { radiusM: leeway[1] } : {}) };
  await checkWay(router, { costing: STANDARD, from: start, to: end });
  // A failed blue-light search never costs the crew the standard route
  // (review, 27 Dec 2026): it's reported as a failed check instead.
  const [firstStandard, firstPolice] = await Promise.all([
    router.route({ costing: STANDARD, from: start, to: end }),
    opts.standardOnly
      ? null
      : router.route({ costing: POLICE, from: start, to: end }).catch((err: unknown) => {
          if (err instanceof AbandonedError) throw err;
          return "failed" as const;
        }),
  ]);
  const safeStandard = await withinLimits(router, STANDARD, vehicle, start, end, [], firstStandard);
  if (!safeStandard) throw new NoSafeRouteError();
  const standard = { ...safeStandard.route, ways: waysOf(safeStandard.edges) };
  if (!firstPolice) return { standard, police: null, noPoliceReason: "not-checked" };
  if (firstPolice === "failed") return { standard, police: null, noPoliceReason: "check-failed" };
  try {
    return await policePlan(router, opts, vehicle, start, end, standard, firstPolice, STANDARD, POLICE);
  } catch (err) {
    if (err instanceof AbandonedError || err instanceof NoSafeRouteError) throw err;
    return { standard, police: null, noPoliceReason: "check-failed" };
  }
}

/** The blue-light half of a plan, once the standard route is known. */
async function policePlan(
  router: Router,
  opts: PlanOptions,
  vehicle: VehicleType,
  start: Waypoint,
  end: Waypoint,
  standard: Plan["standard"],
  firstPolice: Route,
  STANDARD: Costing,
  POLICE: Costing,
): Promise<Plan> {

  const worthIt = (r: Route) => {
    const saving = standard.durationS - r.durationS;
    return saving >= opts.minSavingSeconds && saving >= standard.durationS * opts.minSavingFraction;
  };

  const exclude: LngLat[] = [];
  let police: Route = firstPolice;
  for (let attempt = 0; attempt <= MAX_REROUTES; attempt++) {
    if (!worthIt(police)) return { standard, police: null, noPoliceReason: "not-faster" };

    const safe = await withinLimits(router, POLICE, vehicle, start, end, exclude, police);
    if (!safe) return { standard, police: null, noPoliceReason: "vehicle-limit-unavoidable" };
    police = safe.route;
    if (!worthIt(police)) return { standard, police: null, noPoliceReason: "not-faster" };
    const edges = safe.edges;
    const detection = await detectRestrictions(router, police.shape, edges, opts.restrictionCheckBudget, STANDARD);
    const blocked = detection.restrictions.filter((r) => r.kind === "wrong-way");

    if (blocked.length === 0) {
      if (detection.restrictions.length === 0) {
        return { standard, police: null, noPoliceReason: "no-restrictions-found" };
      }
      return {
        standard,
        police: {
          ...police,
          ways: waysOf(edges),
          savingS: standard.durationS - police.durationS,
          restrictions: detection.restrictions.map(({ excludePoints: _e, ...r }) => r),
          restrictionsComplete: detection.complete,
        },
      };
    }

    // Never against the flow of a one-way street: block those sections and try again.
    for (const r of blocked) exclude.push(...r.excludePoints);
    try {
      police = await router.route({ costing: POLICE, from: start, to: end, exclude });
    } catch (err) {
      // No way left once the wrong-way sections are blocked: no blue-light
      // route, but the standard route still stands.
      if (err instanceof ValhallaError && err.code === 442) {
        return { standard, police: null, noPoliceReason: "wrong-way-unavoidable" };
      }
      throw err;
    }
  }
  return { standard, police: null, noPoliceReason: "wrong-way-unavoidable" };
}

/** No route avoids the limits the vehicle can't take. */
export class NoSafeRouteError extends Error {
  constructor(message = "No route found that avoids low bridges and weight limits for this vehicle.") {
    super(message);
  }
}
