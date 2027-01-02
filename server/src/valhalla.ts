import type { Costing } from "./costing.js";
import { decodePolyline6, type LngLat } from "./geo.js";
import { Lanes, planContext, throwIfAbandoned } from "./planContext.js";

export interface Waypoint {
  point: LngLat;
  /** Direction of travel at this point, degrees from north; snaps to roads going this way. */
  heading?: number;
  /**
   * Only snap to a road from which at least this many junctions can be
   * reached: keeps a start off a small island of roads (inside a park or
   * an estate) that leads nowhere. Valhalla's default is 50.
   */
  reachability?: number;
  /**
   * Any road within this many metres will do: for a point on a road closed
   * at this hour (Bank junction is buses only on weekdays), so the route
   * reaches the nearest road it can use.
   */
  radiusM?: number;
  /** Where the door is, when the route ends at a point on its street: says which side it's on. */
  door?: LngLat;
}

export interface Maneuver {
  type: number;
  instruction: string;
  streetNames: string[];
  lengthM: number;
  timeS: number;
  beginShapeIndex: number;
  endShapeIndex: number;
}

export interface Route {
  durationS: number;
  distanceM: number;
  shape: LngLat[];
  maneuvers: Maneuver[];
  /**
   * The OpenStreetMap ways along the route, by shape index. The phone times
   * itself along them for opt-in learning, so no GPS has to leave it.
   */
  ways?: RouteWay[];
  /**
   * Private gates or roads the route can't avoid: no other way in, so the
   * crew may need a code or a key. Absent when there are none.
   */
  privateAccess?: PrivateAccess[];
}

export interface PrivateAccess {
  kind: "private-gate" | "private-road";
  /** E.g. "Private gate: Gated Mews". */
  description: string;
  location: { lat: number; lng: number };
  streets: string[];
}

export interface RouteWay {
  wayId: number;
  beginShapeIndex: number;
  endShapeIndex: number;
}

/** Runs of edges on the same way, as one entry each. */
export function waysOf(edges: TraceEdge[]): RouteWay[] {
  const out: RouteWay[] = [];
  for (const e of edges) {
    if (e.wayId === undefined) continue;
    const last = out[out.length - 1];
    if (last && last.wayId === e.wayId && last.endShapeIndex === e.beginShapeIndex) last.endShapeIndex = e.endShapeIndex;
    else out.push({ wayId: e.wayId, beginShapeIndex: e.beginShapeIndex, endShapeIndex: e.endShapeIndex });
  }
  return out;
}

export interface TraceEdge {
  names: string[];
  /** OpenStreetMap way the edge is part of (for learned speeds); absent from test doubles. */
  wayId?: number;
  beginShapeIndex: number;
  endShapeIndex: number;
  beginHeading: number;
  endHeading: number;
  /** A gate, bollards or other barrier where the edge ends; absent from test doubles. */
  endsAtBarrier?: boolean;
}

export class ValhallaError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
    /** Valhalla's own error code, e.g. 442 no route, 171 no road near a point. */
    readonly code: number | undefined,
  ) {
    super(message);
  }
}

export interface RouteRequest {
  costing: Costing;
  from: Waypoint;
  to: Waypoint;
  /** Points whose nearest road must not be used. */
  exclude?: LngLat[];
  /** Skip turn-by-turn text; cheaper when only the distance matters. */
  distanceOnly?: boolean;
  /** Closed rings of [lng, lat]; roads crossing them aren't used (live closures). */
  avoidAreas?: LngLat[][];
  /**
   * Ignore restrictions that depend on the hour (Bank junction, buses only on
   * weekdays): tells a road closed at this hour from no way there at all.
   */
  anyTime?: boolean;
}

/** Signed size and weight limits on the road at a point (metres, tonnes). */
export interface SizeLimits {
  height?: number;
  width?: number;
  length?: number;
  weight?: number;
  /**
   * A private road, or one signed for access only: Valhalla's
   * "destination only". Fine to start or end on, never to cut through.
   */
  private?: boolean;
}

export interface Router {
  route(req: RouteRequest): Promise<Route>;
  traceEdges(shape: LngLat[], costing: Costing): Promise<TraceEdge[]>;
  /**
   * For each point, the strictest limits on roads there with one of the
   * given names (any road if no names). Optional: test doubles leave it out.
   */
  sizeLimitsAt?(points: Array<{ point: LngLat; names: string[] }>): Promise<SizeLimits[]>;
  /**
   * For each point (a barrier on a route), whether it shuts cars out: a
   * private or locked gate, or bollards. Optional: test doubles leave it out.
   */
  closedBarriersAt?(points: LngLat[]): Promise<boolean[]>;
  /** The route along a driven track, matched to the roads. Optional: test doubles leave it out. */
  traceRoute?(points: LngLat[], costing: Costing): Promise<Route>;
}

/** The road a GPS trace was on at its last point. */
export interface MatchedRoad {
  names: string[];
  /** Signed limit in km/h from OSM maxspeed; undefined when not tagged. */
  speedLimitKph?: number;
}

/** A road edge at or near a point, from Valhalla's /locate. */
export interface LocatedEdge {
  names: string[];
  /** Direction of travel along the edge at the point, degrees. */
  heading: number;
  /** 0 at the edge's start node, 1 at its end node. */
  percentAlong: number;
  lengthM: number;
  /** Edge geometry in travel order, start node to end node. */
  shape: LngLat[];
  car: boolean;
  /** Valhalla's road use: "road", "service_road", "footway", … */
  use: string;
  speedLimitKph?: number;
  /** The point on the edge nearest the one asked about, and how far it is; absent from test doubles. */
  at?: LngLat;
  distanceM?: number;
}

/** How widely to look: within radiusM, and public roads only (no service roads or driveways). */
export interface LocateOptions {
  radiusM?: number;
  publicRoads?: boolean;
}

export interface Matcher {
  matchRoad(points: LngLat[]): Promise<MatchedRoad | null>;
  locate(point: LngLat, heading?: number, options?: LocateOptions): Promise<LocatedEdge[]>;
}

const location = (w: Waypoint) => ({
  lat: w.point[1],
  lon: w.point[0],
  ...(w.heading !== undefined ? { heading: Math.round(w.heading), heading_tolerance: 45 } : {}),
  ...(w.reachability !== undefined ? { minimum_reachability: w.reachability } : {}),
  ...(w.radiusM !== undefined ? { radius: w.radiusM } : {}),
  ...(w.door ? { display_lat: w.door[1], display_lon: w.door[0] } : {}),
});

interface ValhallaRouteResponse {
  trip: {
    summary: { time: number; length: number };
    legs: Array<{
      shape: string;
      maneuvers: Array<{
        type: number;
        instruction: string;
        street_names?: string[];
        length: number;
        time: number;
        begin_shape_index: number;
        end_shape_index: number;
      }>;
    }>;
  };
}

interface ValhallaTraceResponse {
  edges?: Array<{
    names?: string[];
    way_id?: number;
    begin_shape_index: number;
    end_shape_index: number;
    begin_heading: number;
    end_heading: number;
    end_node?: { type?: string };
  }>;
}

/** Valhalla's node types for something across the road. */
const BARRIERS = new Set(["gate", "bollard", "sump_buster"]);

const LIMIT_TYPES: Record<string, "height" | "width" | "length" | "weight"> = {
  max_height: "height",
  max_width: "width",
  max_length: "length",
  max_weight: "weight",
};

interface ValhallaLocateResponse {
  nodes?: Array<{ type?: string; private_access?: boolean; access?: { car?: boolean; bus?: boolean } }> | null;
  edges?: Array<{
    access_restrictions?: Array<{ type: string; value: number; car?: boolean; bus?: boolean; truck?: boolean }>;
    heading: number;
    percent_along: number;
    correlated_lat: number;
    correlated_lon: number;
    distance: number;
    edge_info: { names?: string[]; shape: string; speed_limit?: number };
    edge: {
      forward: boolean;
      access: { car: boolean };
      destination_only?: boolean;
      classification: { use: string };
      geo_attributes: { length: number };
    };
  }> | null;
}

/** Valhalla reports 0 for "not tagged" and 255 for "no limit"; neither is a number to show. */
const signedLimit = (kph?: number) => (kph && kph > 0 && kph < 255 ? kph : undefined);

function tripRoute(data: ValhallaRouteResponse): Route {
  // A trace can come back in several legs where it lost the road; join them.
  const shape: LngLat[] = [];
  const maneuvers: Maneuver[] = [];
  for (const [k, leg] of data.trip.legs.entries()) {
    const offset = Math.max(0, shape.length - 1);
    const legShape = decodePolyline6(leg.shape);
    shape.push(...(shape.length ? legShape.slice(1) : legShape));
    const last = k === data.trip.legs.length - 1;
    for (const m of leg.maneuvers ?? []) {
      // Arrival at the end of a leg that isn't the last isn't an arrival.
      if (!last && ARRIVE_TYPES.has(m.type)) continue;
      maneuvers.push({
        type: m.type,
        instruction: m.instruction,
        streetNames: m.street_names ?? [],
        lengthM: m.length * 1000,
        timeS: m.time,
        beginShapeIndex: m.begin_shape_index + offset,
        endShapeIndex: m.end_shape_index + offset,
      });
    }
  }
  return { durationS: data.trip.summary.time, distanceM: data.trip.summary.length * 1000, shape, maneuvers };
}

/** Valhalla's "you have arrived" maneuver types. */
export const ARRIVE_TYPES = new Set([4, 5, 6]);

/** Talks to a Valhalla server over HTTP. */
/**
 * The furthest a road can be from the car and still be "the road it's on".
 * Valhalla otherwise looks up to 35 km away: outside the map data (near Tring,
 * 27 Dec 2026) Pursuit showed a road miles off, with that road's speed limit.
 * GPS is rarely more than 30 m out; 75 m allows for a dual carriageway.
 */
export const LOCATE_CUTOFF_M = 75;

const LONDON = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London", dateStyle: "short", timeStyle: "short" });

/**
 * The time in London as Valhalla wants it, "2027-01-01T14:05". For restriction
 * checks, which ask about this moment (its "invariant" time, type 3): with
 * "leave now" a check with no way through, the usual sign of a restriction,
 * searched the whole map one way for about a second. This way it searches from
 * both ends and gives up several times sooner (1 Jan 2027).
 */
export function londonTime(now = new Date()): string {
  return LONDON.format(now).replace(" ", "T");
}

export class ValhallaClient implements Router, Matcher {
  private readonly lanes: Lanes;

  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs = 15000,
    /** Calls sent at once: Valhalla's server_threads (docker-compose.yml). */
    slots = 2,
  ) {
    this.lanes = new Lanes(slots);
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    const ctx = planContext.getStore();
    throwIfAbandoned(ctx?.signal);
    return this.lanes.run(ctx?.urgent ?? false, () => this.send<T>(path, body, ctx?.signal));
  }

  private async send<T>(path: string, body: unknown, given: AbortSignal | undefined): Promise<T> {
    // Given up while waiting its turn: don't send it.
    throwIfAbandoned(given);
    const timeout = AbortSignal.timeout(this.timeoutMs);
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: given ? AbortSignal.any([timeout, given]) : timeout,
      });
    } catch (err) {
      throwIfAbandoned(given);
      throw new ValhallaError(`Routing engine unreachable: ${(err as Error).message}`, 503, undefined);
    }
    const json = (await res.json().catch(() => ({}))) as { error?: string; error_code?: number };
    if (!res.ok) {
      throw new ValhallaError(json.error ?? `Valhalla returned ${res.status}`, res.status, json.error_code);
    }
    return json as T;
  }

  async route(req: RouteRequest): Promise<Route> {
    const body = {
      locations: [location(req.from), location(req.to)],
      costing: req.costing.costing,
      costing_options: { [req.costing.costing]: req.costing.options },
      // Leave now: time-limited restrictions apply as they do right now.
      ...(req.anyTime ? {} : { date_time: req.distanceOnly ? { type: 3, value: londonTime() } : { type: 0 } }),
      directions_options: req.distanceOnly
        ? { directions_type: "none" }
        : { units: "kilometers", language: "en-GB" },
      ...(req.exclude?.length ? { exclude_locations: req.exclude.map((p) => location({ point: p })) } : {}),
      ...(req.avoidAreas?.length ? { exclude_polygons: req.avoidAreas } : {}),
    };
    return tripRoute(await this.post<ValhallaRouteResponse>("/route", body));
  }

  /** The route along a driven GPS track, matched to the roads, with turn-by-turn. */
  async traceRoute(points: LngLat[], costing: Costing): Promise<Route> {
    const data = await this.post<ValhallaRouteResponse>("/trace_route", {
      shape: points.map(([lon, lat]) => ({ lat, lon })),
      costing: costing.costing,
      costing_options: { [costing.costing]: costing.options },
      shape_match: "map_snap",
      trace_options: { search_radius: 40, gps_accuracy: 15 },
      directions_options: { units: "kilometers", language: "en-GB" },
    });
    return tripRoute(data);
  }

  /** Map-matches a short GPS trace; the road at its last point. Null if it can't be matched. */
  async matchRoad(points: LngLat[]): Promise<MatchedRoad | null> {
    try {
      const data = await this.post<{
        edges?: Array<{ names?: string[]; speed_limit?: number }>;
        matched_points?: Array<{ edge_index?: number; type: string }>;
      }>("/trace_attributes", {
        shape: points.map(([lon, lat]) => ({ lat, lon })),
        // Match whatever the car actually drives, against the flow or not.
        costing: "auto",
        costing_options: { auto: { ignore_oneways: true, ignore_restrictions: true } },
        shape_match: "map_snap",
        trace_options: { search_radius: 35, gps_accuracy: 15 },
        filters: { attributes: ["edge.names", "edge.speed_limit", "matched.edge_index", "matched.type"], action: "include" },
      });
      // The road at the newest point, or none: an earlier point's road is
      // where the car was, not where it is (review, 27 Dec 2026). A newest
      // point off every mapped road means the car has left them.
      const last = data.matched_points?.at(-1);
      if (!last || last.type === "unmatched") return null;
      const edge = last.edge_index !== undefined ? data.edges?.[last.edge_index] : undefined;
      if (!edge) return null;
      return { names: edge.names ?? [], speedLimitKph: signedLimit(edge.speed_limit) };
    } catch (err) {
      if (err instanceof ValhallaError && err.httpStatus < 500) return null;
      throw err;
    }
  }

  /** Road edges at a point; with a heading, only those running that way. None further than LOCATE_CUTOFF_M. */
  async locate(point: LngLat, heading?: number, options: LocateOptions = {}): Promise<LocatedEdge[]> {
    let data: ValhallaLocateResponse[];
    try {
      data = await this.locateRaw(point, heading, options);
    } catch (err) {
      // No road within the cutoff: Valhalla may answer with an error rather than no edges.
      if (err instanceof ValhallaError && err.httpStatus < 500) return [];
      throw err;
    }
    return (data[0]?.edges ?? []).map((e) => {
      const shape = decodePolyline6(e.edge_info.shape);
      return {
        names: e.edge_info.names ?? [],
        heading: e.heading,
        percentAlong: e.percent_along,
        lengthM: e.edge.geo_attributes.length,
        // Shapes are stored once per road; a reverse-direction edge reads them backwards.
        shape: e.edge.forward ? shape : shape.reverse(),
        car: e.edge.access.car,
        use: e.edge.classification.use,
        speedLimitKph: signedLimit(e.edge_info.speed_limit),
        at: [e.correlated_lon, e.correlated_lat] as LngLat,
        distanceM: e.distance,
      };
    });
  }

  private locateRaw(point: LngLat, heading: number | undefined, options: LocateOptions): Promise<ValhallaLocateResponse[]> {
    return this.post<ValhallaLocateResponse[]>("/locate", {
      locations: [
        {
          ...location({ point, heading }),
          ...(options.radiusM ? { radius: options.radiusM } : {}),
          search_cutoff: LOCATE_CUTOFF_M,
          // Valhalla's lowest road class searched: residential leaves out service roads and driveways.
          ...(options.publicRoads ? { search_filter: { min_road_class: "residential" } } : {}),
        },
      ],
      costing: "auto",
      costing_options: { auto: { ignore_oneways: true } },
      verbose: true,
    });
  }

  async sizeLimitsAt(points: Array<{ point: LngLat; names: string[] }>): Promise<SizeLimits[]> {
    const out: SizeLimits[] = [];
    // Batched: one request per hundred points.
    for (let i = 0; i < points.length; i += 100) {
      const batch = points.slice(i, i + 100);
      const data = await this.post<ValhallaLocateResponse[]>("/locate", {
        locations: batch.map((p) => location({ point: p.point })),
        costing: "auto",
        costing_options: { auto: { ignore_oneways: true, ignore_restrictions: true } },
        verbose: true,
      });
      batch.forEach((p, k) => {
        const limits: SizeLimits = {};
        for (const edge of data[k]?.edges ?? []) {
          const names = edge.edge_info.names ?? [];
          if (p.names.length && !names.some((n) => p.names.includes(n))) continue;
          if (edge.edge.destination_only) limits.private = true;
          for (const r of edge.access_restrictions ?? []) {
            const key = LIMIT_TYPES[r.type];
            if (!key || !(r.car || r.bus || r.truck) || !(r.value > 0)) continue;
            limits[key] = Math.min(limits[key] ?? Infinity, r.value);
          }
        }
        out.push(limits);
      });
    }
    return out;
  }

  async closedBarriersAt(points: LngLat[]): Promise<boolean[]> {
    const out: boolean[] = [];
    for (let i = 0; i < points.length; i += 100) {
      const batch = points.slice(i, i + 100);
      const data = await this.post<ValhallaLocateResponse[]>("/locate", {
        locations: batch.map((point) => location({ point })),
        costing: "auto",
        costing_options: { auto: { ignore_oneways: true, ignore_restrictions: true } },
        verbose: true,
      });
      batch.forEach((_, k) => {
        // Valhalla lets cars through a private gate for a time penalty, so
        // it's found here and routed round. (The map build marks a locked
        // gate private.) Bollards it already treats as closed.
        const nodes = (data[k]?.nodes ?? []).filter((n) => n.type && BARRIERS.has(n.type));
        out.push(nodes.some((n) => n.private_access || n.access?.car === false));
      });
    }
    return out;
  }

  /** The road edges a route shape runs along, in order. */
  async traceEdges(shape: LngLat[], costing: Costing): Promise<TraceEdge[]> {
    const data = await this.post<ValhallaTraceResponse>("/trace_attributes", {
      shape: shape.map(([lon, lat]) => ({ lat, lon })),
      costing: costing.costing,
      costing_options: { [costing.costing]: costing.options },
      // The exact walk first; where it can't follow the shape (Homerton and
      // St Mary's A&E, 26 Nov: "edge_walk algorithm failed"), map matching,
      // rather than no route at all.
      shape_match: "walk_or_snap",
      filters: {
        attributes: [
          "edge.names",
          "edge.way_id",
          "edge.begin_shape_index",
          "edge.end_shape_index",
          "edge.begin_heading",
          "edge.end_heading",
          "node.type",
        ],
        action: "include",
      },
    });
    // Indices are into Valhalla's matched shape, which can have a point more
    // than the one sent (where it snaps the end); keep them in our shape.
    const last = shape.length - 1;
    return (data.edges ?? []).map((e) => ({
      names: e.names ?? [],
      wayId: e.way_id,
      beginShapeIndex: Math.min(e.begin_shape_index, last),
      endShapeIndex: Math.min(e.end_shape_index, last),
      beginHeading: e.begin_heading,
      endHeading: e.end_heading,
      endsAtBarrier: !!e.end_node?.type && BARRIERS.has(e.end_node.type),
    }));
  }
}
