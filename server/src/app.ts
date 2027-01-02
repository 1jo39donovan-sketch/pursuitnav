import { createHash, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";

import cors from "@fastify/cors";
import Fastify, { LogController, type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";

import type { ClosureAwareRoute, ClosureFeed } from "./closures.js";
import type { ServerConfig } from "./config.js";
import { BANDS, type LearningStore, type Sample } from "./learning.js";
import { network, RateLimiter } from "./rateLimit.js";
import { ROAD_CHOICES, VEHICLE_TYPES, type RoadChoice, type VehicleType } from "./costing.js";
import type { LngLat } from "./geo.js";
import { streetsAt } from "./doors.js";
import type { DoorAt, NearestDoor, WhereIs } from "./nominatim.js";
import { AbandonedError, planContext } from "./planContext.js";
import { entranceFinder } from "./entrances.js";
import { imageryRoutes } from "./imagery.js";
import { osMapsRoutes } from "./osMaps.js";
import { offlineMapRoutes } from "./offlineMap.js";
import { privacyPage, supportPage, termsPage } from "./pages.js";
import { usagePage } from "./privatePages.js";
import { exportFile, usageExport } from "./usageExport.js";
import { choose, graph, GRAPH_JS, graphCsv, graphFile, graphPage, graphSvg } from "./usageGraph.js";
import { dataRelease, machineMemory } from "./serverInfo.js";
import { PlacesError, type PlacesClient } from "./places.js";
import { FollowWrongWayError, planFollow } from "./follow.js";
import { NoSafeRouteError, planRoutes } from "./plan.js";
import { problemRoutes } from "./problemRoutes.js";
import type { ProblemStore } from "./problems.js";
import { pursuitInfo } from "./pursuit.js";
import { StandingStore } from "./standing.js";
import { standingRoutes } from "./standingRoutes.js";
import { streetEnd } from "./streetEnd.js";
import {
  MAX_AWAY,
  MAX_BLOB_CHARS,
  MAX_MESSAGE_CHARS,
  MAX_SEALED_CODE_CHARS,
  MESSAGE_MAX_MS,
  NoSuchTeamError,
  TeamExistsError,
  TeamFullError,
  TeamStore,
  TeamTokenError,
  TooManyMovesError,
  WAIT_MAX_MS,
  type Reader,
} from "./teams.js";
import { APP_EVENTS, fromCrew, PLATFORMS, USED_NAMES, type UsageStore, type UsedKind } from "./usage.js";
import { ValhallaError, type Matcher, type Router } from "./valhalla.js";

const point = {
  type: "object",
  required: ["lat", "lng"],
  additionalProperties: false,
  properties: {
    lat: { type: "number", minimum: -90, maximum: 90 },
    lng: { type: "number", minimum: -180, maximum: 180 },
  },
} as const;

interface FollowBody {
  from: { lat: number; lng: number; heading?: number };
  /** Their track as [lng, lat], oldest first, ending where they are. */
  track: number[][];
  vehicle?: VehicleType;
  roads?: RoadChoice;
}

interface RoutesBody {
  /** heading: direction of travel in degrees, when moving, so the route starts that way. */
  from: { lat: number; lng: number; heading?: number };
  /** street: the picked address's street, so the route ends on it and not on a nearer road behind. */
  to: { lat: number; lng: number; street?: string };
  /** What's being driven; routes avoid limits it can't take. Defaults to a car. */
  vehicle?: VehicleType;
  /** Only the standard route (quick), for showing while the full plan is worked out. */
  standardOnly?: boolean;
  /** Asked for before the tap (the app's likely match): not counted as a planned route. */
  prefetch?: boolean;
  /** Prefer main roads (default) or any roads. */
  roads?: RoadChoice;
}

/** Constant-time check of an "Authorization: Bearer <token>" header. */
export function bearerMatches(header: string | undefined, token: string): boolean {
  const given = /^Bearer (.+)$/i.exec(header ?? "")?.[1] ?? "";
  // Compared as hashes, so the lengths match and nothing leaks through timing.
  const digest = (v: string) => createHash("sha256").update(v).digest();
  return given.length > 0 && timingSafeEqual(digest(given), digest(token));
}

/**
 * The same check for a browser, which asks for a password itself
 * ("Authorization: Basic <name:password>"): the password is the token, and
 * any name will do.
 */
export function basicMatches(header: string | undefined, token: string): boolean {
  const given = /^Basic (.+)$/i.exec(header ?? "")?.[1] ?? "";
  const pair = Buffer.from(given, "base64").toString("utf8");
  const colon = pair.indexOf(":");
  return colon >= 0 && bearerMatches(`Bearer ${pair.slice(colon + 1)}`, token);
}

function routeError(err: unknown, req: FastifyRequest, reply: FastifyReply) {
  // The phone has gone; nobody reads this, and it isn't a server error.
  if (err instanceof AbandonedError) return reply.code(499).send({ error: "abandoned" });
  if (err instanceof NoSafeRouteError) {
    return reply.code(422).send({ error: "no-safe-route", message: err.message });
  }
  if (err instanceof ValhallaError) {
    if (err.code === 442) {
      return reply.code(422).send({ error: "no-route", message: "No route between these points." });
    }
    if (err.code === 171) {
      return reply.code(422).send({ error: "no-road-near", message: "No road found near one of the points." });
    }
    // Valhalla refusing this one request (bad location, too far…) is about the route; only its own
    // failure (5xx) means routing is down, which the app shows as the server not working.
    if (err.httpStatus < 500) {
      return reply.code(422).send({ error: "no-route", message: "No route found to there." });
    }
    req.log.error({ status: err.httpStatus, code: err.code }, "routing engine error");
    return reply.code(503).send({ error: "routing-unavailable", message: "Routing is unavailable. Try again." });
  }
  throw err;
}

const teamId = { type: "string", pattern: "^[0-9a-f]{32}$" } as const;
const teamParams = {
  type: "object",
  required: ["teamId", "memberId"],
  properties: { teamId, memberId: teamId },
} as const;
const token = { type: "string", minLength: 32, maxLength: 64 } as const;

/**
 * The member asking, from "Authorization: Bearer <memberId>.<token>"; undefined
 * without the header (an older app). A header that isn't that is nobody.
 */
export function teamReader(header: string | undefined): Reader | undefined {
  if (header === undefined) return undefined;
  const m = /^Bearer ([0-9a-f]{32})\.([^\s]{32,64})$/i.exec(header);
  return { memberId: m?.[1] ?? "", token: m?.[2] ?? "" };
}

/** How long a pursuit answer waits for the house number once the road is known, ms. */
const DOOR_WAIT_MS = 500;
/** Where the web app is served (own domain and GitHub Pages) and local development. */
export const DEFAULT_ORIGINS = [
  "https://bluerouteapp.com",
  "https://www.bluerouteapp.com",
  "https://1jo39donovan-sketch.github.io",
  "http://localhost:8081",
  "http://localhost:19006",
];
/** Requests a minute from one address. */
export const RATE_LIMIT_PER_MINUTE = 600;
/** Team code changes a minute from one address: a crew needs one or two. */
export const MOVES_PER_MINUTE = 10;

/** How far from a building its street can be: the back of a long terrace is further from it than from the next. */
export const STREETS_M = 60;

export function buildApp(
  config: ServerConfig,
  router: Router,
  places?: PlacesClient,
  matcher?: Matcher,
  /** Live road closures; the router passed in already avoids them. */
  closures?: Pick<ClosureFeed, "summary">,
  teams: TeamStore = new TeamStore(),
  /** Opt-in learning totals; uploads are refused without it. */
  learning?: LearningStore,
  /** Usage counts (no positions, no addresses); not counted without it. */
  usage?: UsageStore,
  /** The house number by a point, for Pursuit; left out without our own Nominatim. */
  nearestDoor?: NearestDoor,
  /** What's at a point (door, road, postcode), for "Where am I"; left out without our own Nominatim. */
  whereIs?: WhereIs,
  standing: StandingStore = new StandingStore(teams),
  /** The map's own number at a building, for adding a missing one; off without our own Nominatim. */
  doorAt?: DoorAt,
  /** Problem reports from the app; refused without it. */
  problems?: ProblemStore,
): FastifyInstance {
  teams.standing = standing;
  // Requests carry officers' positions and control-room addresses, so the
  // API never logs requests or bodies; only failures, without their payloads.
  const app = Fastify({
    // Requests reach the API only through Caddy on Docker's private network:
    // trust the address it forwards, and only from there.
    trustProxy: "loopback,uniquelocal",
    logger: { level: "warn" },
    logController: new LogController({ disableRequestLogging: true }),
  });

  // Ended teams are deleted on time (12 hours after they start), even with
  // no requests coming in.
  const teamSweeper = setInterval(() => {
    teams.sweepNow();
    standing.sweep();
  }, 60_000);
  teamSweeper.unref();
  app.addHook("onClose", async () => clearInterval(teamSweeper));

  // The phone app doesn't need CORS; the browser preview of the app does.
  // There are no cookies or credentials to protect.
  // The browser asks before each cross-site request with custom headers (a
  // CORS preflight); let it keep the answer, so a first search doesn't pay for
  // an extra round trip every time. Browsers cap this (Safari at 10 minutes,
  // Chrome at 2 hours).
  // ETag readable from the web app, so it re-downloads the places file only when it has changed.
  // Only our own web pages may call from a browser (PM, item 15).
  const origins = new Set(config.corsOrigins ?? DEFAULT_ORIGINS);
  app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || origins.has(origin)),
    methods: ["GET", "POST", "PUT", "DELETE"],
    maxAge: 86_400,
    exposedHeaders: ["etag"],
  });

  // A limit per address, so one misbehaving client (or a scraper) can't
  // starve the crews. Generous: phones on mobile data can share an address,
  // and Pursuit alone asks once a second. Kept in memory only; addresses are
  // never logged or stored.
  const perMinute = config.rateLimitPerMinute ?? RATE_LIMIT_PER_MINUTE;
  if (perMinute > 0) {
    const limiter = new RateLimiter(perMinute);
    app.addHook("onRequest", async (req, reply) => {
      if (req.url === "/health" || req.method === "OPTIONS") return;
      // The address Caddy saw. Never a header the client sends: Cloudflare
      // isn't in front (DNS only), so cf-connecting-ip was whatever the caller
      // chose, a fresh one each request got round the limit (review, 27 Dec
      // 2026). Caddy also strips it.
      const key = network(req.ip);
      if (!limiter.allow(key)) {
        return reply
          .code(429)
          .header("retry-after", "60")
          .send({ error: "rate-limited", message: "Too many requests from this connection. Try again in a minute." });
      }
    });
  }

  // Answers that mean "this feature isn't set up here" (no OS Places key, map
  // data not built yet). Deliberate, so not counted as server errors.
  const notSetUp = new WeakSet<FastifyRequest>();

  // Usage counts. Each request may carry the app's random install ID and its
  // version; they're counted (hashed, by day) and nothing else about the
  // request is kept. Plans and failures are counted by kind, never by content.
  // Counting must never fail a crew's request: a fault in the usage
  // database is logged (without the request) and the request goes on.
  const count = (what: () => void) => {
    try {
      what();
    } catch (err) {
      app.log.warn(`usage counting failed: ${(err as Error).message}`);
    }
  };
  if (usage) {
    app.addHook("onRequest", async (req) => {
      const id = req.headers["x-install-id"];
      const version = req.headers["x-app-version"];
      if (fromCrew(version)) count(() => usage.seen(typeof id === "string" ? id : undefined, typeof version === "string" ? version : undefined));
    });
    app.addHook("onResponse", async (req, reply) => {
      count(() => {
        const path = req.routeOptions.url;
        if (reply.statusCode >= 500 && !notSetUp.has(req)) usage.add("server_errors");
        if (path !== "/v1/routes" && path !== "/v1/follow") return;
        if (!fromCrew(req.headers["x-app-version"])) return;
        if (reply.statusCode === 422) usage.add("route_failures");
        // The app asks for the standard route alone first, then the full plan: count the plan once.
        // A plan asked for before the tap is counted by the app only if it's used ("plan" event).
        const body = req.body as { standardOnly?: boolean; prefetch?: boolean } | undefined;
        if (reply.statusCode === 200 && body?.standardOnly !== true && body?.prefetch !== true) usage.add("routes_asked");
      });
    });
  }

  const inBounds = ({ lat, lng }: { lat: number; lng: number }) => {
    const [west, south, east, north] = config.bounds;
    return lng >= west && lng <= east && lat >= south && lat <= north;
  };

  // ok: the API is up. routing and places say whether the map data is built
  // yet (on a new server that takes 20–40 minutes after the API starts).
  // addresses: which address providers this server has; nominatim, whether
  // its house-number database is built and answering.
  app.get("/health", async () => {
    const routing = await fetch(`${config.valhallaUrl}/status`, { signal: AbortSignal.timeout(2000) })
      .then((res) => res.ok)
      .catch(() => false);
    const placesData = await stat(config.placesFile)
      .then(() => true)
      .catch(() => false);
    const addresses = (await places?.status?.()) ?? { osNames: false, nominatim: false, osPlaces: false };
    return {
      ok: true,
      routing,
      places: placesData,
      addresses,
      learning: Boolean(learning),
      osMaps: Boolean(config.osMapsKey),
      // Push alerts to iPhones are set up: all three APNS values, and a key this
      // server can read (server.ts). Not that Apple accepts it: that shows on the first EMER.
      push: teams.onAlert !== undefined,
      imagery: config.imagery !== false,
      ...(closures ? { closures: closures.summary().active } : {}),
      // Which feeds are being read (TfL, National Highways): null if one hasn't answered in the last hour.
      ...(closures?.summary().sources ? { closureSources: closures.summary().sources } : {}),
      ...(config.version ? { version: config.version } : {}),
      ...(await dataRelease(config.placesFile).then((data) => (data ? { data } : {}))),
    };
  });

  // Linked from the app and the store listings.
  const privacy = privacyPage(config.contactEmail);
  const support = supportPage(config.contactEmail);
  const terms = termsPage(config.contactEmail);
  app.get("/privacy", async (_req, reply) => reply.type("text/html; charset=utf-8").send(privacy));
  app.get("/support", async (_req, reply) => reply.type("text/html; charset=utf-8").send(support));
  app.get("/terms", async (_req, reply) => reply.type("text/html; charset=utf-8").send(terms));
  app.get("/", async (_req, reply) => reply.redirect("/support"));

  app.post<{ Body: RoutesBody }>(
    "/v1/routes",
    {
      schema: {
        body: {
          type: "object",
          required: ["from", "to"],
          additionalProperties: false,
          properties: {
            from: {
              ...point,
              properties: { ...point.properties, heading: { type: "number", minimum: 0, maximum: 360 } },
            },
            to: { ...point, properties: { ...point.properties, street: { type: "string", maxLength: 200 } } },
            vehicle: { type: "string", enum: [...VEHICLE_TYPES] },
            standardOnly: { type: "boolean" },
            prefetch: { type: "boolean" },
            roads: { type: "string", enum: [...ROAD_CHOICES] },
          },
        },
      },
    },
    async (req, reply) => {
      const { from, to, vehicle, standardOnly, roads } = req.body;
      if (!inBounds(from) || !inBounds(to)) {
        return reply.code(422).send({ error: "outside-area", message: "Both points must be in the covered area." });
      }
      const toLngLat = (p: { lat: number; lng: number }): LngLat => [p.lng, p.lat];
      // Given up by the phone (the connection closes before the answer): stop working it out.
      const gone = new AbortController();
      reply.raw.on("close", () => {
        if (!reply.raw.writableFinished) gone.abort();
      });
      const started = performance.now();
      try {
        // The standard route alone is what a crew waits on before they can go: it goes first.
        const plan = await planContext.run({ urgent: standardOnly === true, signal: gone.signal }, async () => {
          const end = to.street && matcher ? await streetEnd(matcher, toLngLat(to), to.street) : toLngLat(to);
          return planRoutes(router, toLngLat(from), end, { ...config, standardOnly, roads, door: toLngLat(to) }, from.heading, vehicle);
        });
        // How long it took, for the browser's network panel (no addresses or positions in it).
        reply.header("server-timing", `plan;dur=${Math.round(performance.now() - started)}`);
        // A comparison of two of our own estimates, as daily totals. Not one asked for before the tap: it may never be seen.
        if (!standardOnly && !req.body.prefetch && fromCrew(req.headers["x-app-version"])) {
          count(() => {
            usage?.add("app_compared");
            if (!plan.police) return;
            usage?.add("app_blue_offered");
            usage?.add("app_standard_s", Math.round(plan.standard.durationS));
            usage?.add("app_blue_s", Math.round(plan.police.durationS));
          });
        }
        if (!closures) return plan;
        const ignored = [plan.standard, plan.police].some((r) => (r as ClosureAwareRoute | null)?.closuresIgnored);
        return { ...plan, closures: { ...closures.summary(), ignored } };
      } catch (err) {
        return routeError(err, req, reply);
      }
    },
  );

  app.post<{ Body: { query: string } }>(
    "/v1/addresses",
    {
      schema: {
        body: {
          type: "object",
          required: ["query"],
          additionalProperties: false,
          properties: { query: { type: "string", minLength: 2, maxLength: 200 } },
        },
      },
    },
    async (req, reply) => {
      if (!places) {
        notSetUp.add(req);
        return reply
          .code(503)
          .send({ error: "addresses-not-configured", message: "Full address search isn't set up on this server." });
      }
      try {
        // Older apps key each row by uprn; one per row keeps their lists right.
        const addresses = (await places.search(req.body.query)).map((a) => ({ ...a, uprn: a.uprn ?? a.id }));
        return { addresses };
      } catch (err) {
        if (err instanceof PlacesError) {
          // The status only: never the query.
          req.log.error({ status: err.status }, "Address search error");
          return reply.code(err.status).send({ error: "addresses-unavailable", message: "Address search is unavailable." });
        }
        throw err;
      }
    },
  );

  // Pursuit mode: the road the car is on, its speed limit and the next
  // junction, from the last few GPS points. Positions are never logged.
  app.post<{ Body: { points: { lat: number; lng: number }[]; heading?: number } }>(
    "/v1/pursuit",
    {
      schema: {
        body: {
          type: "object",
          required: ["points"],
          additionalProperties: false,
          properties: {
            points: { type: "array", minItems: 1, maxItems: 20, items: point },
            heading: { type: "number", minimum: 0, maximum: 360 },
          },
        },
      },
    },
    async (req, reply) => {
      if (!matcher) {
        notSetUp.add(req);
        return reply.code(503).send({ error: "pursuit-unavailable" });
      }
      const { points, heading } = req.body;
      if (!points.every(inBounds)) {
        return reply.code(422).send({ error: "outside-area", message: "Outside the area BlueRoute covers." });
      }
      const started = performance.now();
      try {
        const here = points[points.length - 1]!;
        // Both at once, and the house number never holds up the road and limit:
        // it gets as long as they take, or half a second, then the answer goes
        // without it (the next one, a second later, has it).
        const door = nearestDoor ? nearestDoor(here.lat, here.lng).catch(() => null) : Promise.resolve(null);
        const info = await pursuitInfo(matcher, points.map((p) => [p.lng, p.lat] as LngLat), heading);
        const near = await Promise.race([door, new Promise<null>((done) => setTimeout(() => done(null), DOOR_WAIT_MS))]);
        reply.header("server-timing", `pursuit;dur=${Math.round(performance.now() - started)}`);
        return { ...info, near };
      } catch (err) {
        if (err instanceof ValhallaError) {
          req.log.error({ status: err.httpStatus, code: err.code }, "routing engine error");
          return reply.code(503).send({ error: "routing-unavailable" });
        }
        throw err;
      }
    },
  );

  // "Where am I": the address at the officer's position, to read out or
  // share. Like every request, the position isn't logged or kept.
  app.post<{ Body: { lat: number; lng: number } }>(
    "/v1/where",
    { schema: { body: point } },
    async (req, reply) => {
      if (!whereIs) {
        notSetUp.add(req);
        return reply.code(503).send({ error: "where-unavailable", message: "Address lookup isn't set up on this server." });
      }
      if (!inBounds(req.body)) {
        return reply.code(422).send({ error: "outside-area", message: "Outside the area BlueRoute covers." });
      }
      return whereIs(req.body.lat, req.body.lng).catch(() => ({ door: null, road: null, postcode: null }));
    },
  );

  // Every named place in London for the app's offline place search. Public
  // OpenStreetMap data: the request carries nothing about the officer.
  // Data files the app keeps a copy of for searching with no signal. Sent
  // gzipped as built, with an ETag so an unchanged file isn't sent again.
  const dataFile = (path: string | undefined, notReady: string, what: string) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      const info = path ? await stat(path).catch(() => null) : null;
      if (!path || !info) {
        notSetUp.add(req);
        return reply.code(503).send({ error: notReady, message: `${what} hasn't been built yet.` });
      }
      const etag = `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
      reply.header("etag", etag).header("last-modified", info.mtime.toUTCString()).header("cache-control", "no-cache");
      if (req.headers["if-none-match"] === etag) return reply.code(304).send();
      return reply
        .header("content-type", "text/plain; charset=utf-8")
        .header("content-encoding", "gzip")
        .header("content-length", info.size)
        .send(createReadStream(path));
    };
  app.get("/v1/places-data", dataFile(config.placesFile, "places-not-ready", "Place data"));
  app.get("/v1/roads-data", dataFile(config.roadsFile, "roads-not-ready", "The road list"));
  app.get("/v1/lines-data", dataFile(config.linesFile, "lines-not-ready", "The transport lines"));

  // The ways into buildings by a door the crew picked (OpenStreetMap
  // entrances): the route can end at the right one. Like every request, the
  // point isn't logged or kept.
  const entrancesAt = entranceFinder(config.entrancesFile);
  app.post<{ Body: { lat: number; lng: number } }>(
    "/v1/entrances",
    { schema: { body: point } },
    async (req, reply) => {
      if (!inBounds(req.body)) {
        return reply.code(422).send({ error: "outside-area", message: "Outside the area BlueRoute covers." });
      }
      const entrances = await entrancesAt(req.body).catch(() => null);
      if (!entrances) {
        notSetUp.add(req);
        return reply.code(503).send({ error: "entrances-not-ready", message: "Entrances haven't been built yet." });
      }
      return { entrances };
    },
  );
  // Before a team adds a door number: the map's own number there, which always
  // stands, or the streets the building could be on. Nothing is kept; the
  // number itself goes to the team, sealed (standingRoutes.ts).
  app.post<{ Body: { lat: number; lng: number } }>("/v1/doors/streets", { schema: { body: point } }, async (req, reply) => {
    if (!doorAt || !matcher) {
      notSetUp.add(req);
      return reply.code(503).send({ error: "doors-unavailable", message: "Adding door numbers isn't set up on this server." });
    }
    const { lat, lng } = req.body;
    if (!inBounds(req.body)) {
      return reply.code(422).send({ error: "outside-area", message: "Outside the area BlueRoute covers." });
    }
    const [map, edges] = await Promise.all([doorAt(lat, lng), matcher.locate([lng, lat], undefined, { radiusM: STREETS_M })]).catch(() => []);
    if (!map || !edges) return reply.code(503).send({ error: "cant-check", message: "Couldn't check the map. Try again." });
    if (map.number) return reply.code(409).send({ error: "already-numbered", number: map.number });
    return { streets: streetsAt(edges, map.road) };
  });
  offlineMapRoutes(app, config.offlineMapDir);
  osMapsRoutes(app, config.osMapsKey, config.bounds, (req) => notSetUp.add(req));
  imageryRoutes(app, config.imagery !== false, config.imageryKey, config.bounds, (req) => notSetUp.add(req));

  // Follow-in: the way a colleague drove, from here. Their track comes from the
  // phone (decrypted there) and, like every request, isn't logged or kept.
  app.post<{ Body: FollowBody }>(
    "/v1/follow",
    {
      schema: {
        body: {
          type: "object",
          required: ["from", "track"],
          additionalProperties: false,
          properties: {
            from: {
              ...point,
              properties: { ...point.properties, heading: { type: "number", minimum: 0, maximum: 360 } },
            },
            track: {
              type: "array",
              minItems: 2,
              maxItems: 600,
              items: { type: "array", minItems: 2, maxItems: 2, items: { type: "number" } },
            },
            vehicle: { type: "string", enum: [...VEHICLE_TYPES] },
            roads: { type: "string", enum: [...ROAD_CHOICES] },
          },
        },
      },
    },
    async (req, reply) => {
      const { from, track, vehicle, roads } = req.body;
      const points = track as LngLat[];
      if (!inBounds(from) || points.some(([lng, lat]) => !inBounds({ lat, lng }))) {
        return reply.code(422).send({ error: "outside-area", message: "Their track must be in the covered area." });
      }
      try {
        return await planFollow(router, [from.lng, from.lat], points, { ...config, roads }, from.heading, vehicle);
      } catch (err) {
        if (err instanceof FollowWrongWayError) {
          return reply.code(422).send({ error: "follow-refused", message: err.message });
        }
        // 443–445: the track couldn't be matched to the roads.
        if (err instanceof ValhallaError && err.code !== undefined && err.code >= 443 && err.code <= 445) {
          return reply.code(422).send({ error: "follow-refused", message: "Couldn't match their track to the roads." });
        }
        return routeError(err, req, reply);
      }
    },
  );

  // Opt-in learning: per-road times, never positions. Added to the totals and discarded.
  app.post<{ Body: { segments: Sample[] } }>(
    "/v1/learn",
    {
      bodyLimit: 400_000,
      schema: {
        body: {
          type: "object",
          required: ["segments"],
          additionalProperties: false,
          properties: {
            segments: {
              type: "array",
              maxItems: 3000,
              items: {
                type: "object",
                required: ["w", "s", "m", "b"],
                additionalProperties: false,
                properties: {
                  w: { type: "integer", minimum: 1 },
                  s: { type: "number", minimum: 2, maximum: 3600 },
                  m: { type: "number", minimum: 30, maximum: 20000 },
                  b: { type: "string", enum: [...BANDS] },
                },
              },
            },
          },
        },
      },
    },
    async (req, reply) => {
      if (!learning) return reply.code(404).send({ error: "learning-off", message: "Learning isn't switched on." });
      return { added: learning.add(req.body.segments) };
    },
  );

  // Events only the app sees (a navigation or pursuit session starting, a
  // request that timed out). Counts only.
  const eventCounts = {
    type: "object",
    additionalProperties: false,
    properties: Object.fromEntries(
      Object.keys(APP_EVENTS).map((e) => [e, { type: "integer", minimum: 0, maximum: 1000 }]),
    ),
  } as const;
  // What was used, by name: features, settings, and boroughs (usage.ts). Names not on the lists are dropped.
  const usedCounts = {
    type: "object",
    additionalProperties: false,
    properties: Object.fromEntries(
      (Object.keys(USED_NAMES) as UsedKind[])
        .filter((kind) => kind !== "platform")
        .map((kind) => [
          kind,
          {
            type: "object",
            additionalProperties: false,
            properties: Object.fromEntries([...USED_NAMES[kind]].map((name) => [name, { type: "integer", minimum: 0, maximum: 1000 }])),
          },
        ]),
    ),
  } as const;
  app.post<{
    Body: {
      events: Record<string, number>;
      evidence?: Record<string, number>;
      platform?: string;
      used?: Partial<Record<UsedKind, Record<string, number>>>;
      regular?: { period: string; uses: number }[];
    };
  }>(
    "/v1/usage",
    {
      schema: {
        body: {
          type: "object",
          required: ["events"],
          additionalProperties: false,
          properties: {
            events: eventCounts,
            // The same kinds of count, only from phones that agreed to share them as evidence.
            evidence: eventCounts,
            platform: { type: "string", enum: Object.keys(PLATFORMS) },
            used: usedCounts,
            // Said once each: used this week or month (1), and came back in it (2).
            regular: {
              type: "array",
              maxItems: 4,
              items: {
                type: "object",
                required: ["period", "uses"],
                additionalProperties: false,
                properties: { period: { type: "string", pattern: "^\\d{4}-\\d{2}(-\\d{2})?$" }, uses: { type: "integer", minimum: 1, maximum: 2 } },
              },
            },
          },
        },
      },
    },
    async (req) => {
      for (const [event, n] of Object.entries(req.body.events)) usage?.add(APP_EVENTS[event]!, n);
      const { evidence, platform, used, regular } = req.body;
      const header = req.headers["x-install-id"];
      const id = typeof header === "string" ? header : undefined;
      if (platform) usage?.addUsed(id, "platform", { [platform]: 1 });
      if (platform && regular) usage?.addRegular(id, platform, regular);
      usage?.addEventFeatures(id, req.body.events);
      for (const [kind, counts] of Object.entries(used ?? {})) usage?.addUsed(id, kind as UsedKind, counts);
      if (evidence) {
        usage?.addEvidence(
          id,
          Object.fromEntries(Object.entries(evidence).map(([event, n]) => [APP_EVENTS[event]!, n])),
        );
      }
      // The phone says these once, so it waits for a server that knows them.
      return { ok: true, ...(regular ? { regular: true } : {}) };
    },
  );

  // The counts, for whoever runs the server: Authorization: Bearer <STATS_TOKEN>.
  // Off (404) unless STATS_TOKEN is set.
  const statsToken = config.statsToken;
  problemRoutes(app, statsToken ? problems : undefined, statsToken, () => count(() => usage?.add("problem_reports")));
  app.get("/stats", async (req, reply) => {
    if (!statsToken || !usage) return reply.code(404).send({ error: "not-found" });
    if (!bearerMatches(req.headers.authorization, statsToken)) {
      return reply.code(401).header("www-authenticate", "Bearer").send({ error: "unauthorized" });
    }
    return { ...usage.stats(), activeNow: usage.activeNow(), evidence: usage.evidence(), used: usage.used(), regulars: { week: usage.regulars("week", 5), month: usage.regulars("month", 3) }, problems: problems?.size() ?? 0, server: await machineMemory() };
  });
  // The same counts as a page, for a browser. It asks for the token as a password.
  const notForThem = (req: FastifyRequest, reply: FastifyReply) => {
    if (!statsToken || !usage) return reply.code(404).send({ error: "not-found" });
    reply.header("cache-control", "no-store").header("x-robots-tag", "noindex");
    if (basicMatches(req.headers.authorization, statsToken)) return null;
    return reply
      .code(401)
      .header("www-authenticate", 'Basic realm="BlueRoute usage", charset="UTF-8"')
      .send({ error: "unauthorized" });
  };
  app.get<{ Querystring: Record<string, unknown> }>("/usage/graph", async (req, reply) => {
    const no = notForThem(req, reply);
    if (no) return no;
    return reply
      .type("text/html; charset=utf-8")
      // Its one script turns the graph into a picture. The Caddyfile sets the same.
      .header("content-security-policy", "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
      .send(graphPage(graph(usage!, choose(req.query))));
  });
  app.get("/usage/export", async (req, reply) => {
    const no = notForThem(req, reply);
    if (no) return no;
    return reply
      .type("text/plain; charset=utf-8")
      .header("content-disposition", `attachment; filename="${exportFile()}"`)
      .send(usageExport(usage!));
  });
  app.get("/usage/graph.js", async (req, reply) => {
    const no = notForThem(req, reply);
    if (no) return no;
    return reply.type("text/javascript; charset=utf-8").send(GRAPH_JS);
  });
  for (const kind of ["csv", "svg"] as const) {
    app.get<{ Querystring: Record<string, unknown> }>(`/usage/graph.${kind}`, async (req, reply) => {
      const no = notForThem(req, reply);
      if (no) return no;
      const g = graph(usage!, choose(req.query));
      return reply
        .type(kind === "csv" ? "text/csv; charset=utf-8" : "image/svg+xml; charset=utf-8")
        .header("content-disposition", `attachment; filename="${graphFile(g)}.${kind}"`)
        .send(kind === "csv" ? graphCsv(g) : graphSvg(g, true));
    });
  }
  app.get("/usage", async (req, reply) => {
    const no = notForThem(req, reply);
    if (no) return no;
    return reply.type("text/html; charset=utf-8").send(usagePage(usage!.stats(14), usage!.activeNow(), usage!.evidence(), problems?.size(), usage!.used(), { week: usage!.regulars("week", 4), month: usage!.regulars("month", 3) }));
  });

  // Team sessions. Blobs are sealed on the phones with a key the server never
  // sees; the server keeps them in memory, with a saved copy of the same sealed data so a
  // restart doesn't lose them, for at most 12 hours (a team ends then, saved copy and all).
  app.get<{ Params: { teamId: string } }>(
    "/v1/teams/:teamId",
    { schema: { params: { type: "object", required: ["teamId"], properties: { teamId } } } },
    async (req, reply) => {
      try {
        return teams.load(req.params.teamId, teamReader(req.headers.authorization));
      } catch (err) {
        if (err instanceof TeamTokenError) return reply.code(403).send({ error: "not-in-team", message: err.message });
        if (err instanceof NoSuchTeamError) return reply.code(404).send({ error: "no-team", message: err.message });
        throw err;
      }
    },
  );

  app.put<{
    Params: { teamId: string; memberId: string };
    Body: { token: string; blob: string; create?: boolean; endsAt?: number };
  }>(
    "/v1/teams/:teamId/members/:memberId",
    {
      bodyLimit: MAX_BLOB_CHARS + 1000,
      schema: {
        params: teamParams,
        body: {
          type: "object",
          required: ["token", "blob"],
          additionalProperties: false,
          properties: {
            token,
            blob: { type: "string", minLength: 1, maxLength: MAX_BLOB_CHARS },
            // Only "Start a team" sends this: joining never makes a team.
            create: { type: "boolean" },
            // Remaking a team after a server restart: when it was due to end.
            endsAt: { type: "integer", minimum: 0 },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        return teams.put(
          req.params.teamId,
          req.params.memberId,
          req.body.token,
          req.body.blob,
          req.body.create === true,
          req.body.endsAt,
          req.headers.authorization !== undefined,
        );
      } catch (err) {
        if (err instanceof NoSuchTeamError) return reply.code(404).send({ error: "no-team", message: err.message });
        if (err instanceof TeamTokenError) return reply.code(403).send({ error: "not-yours", message: err.message });
        if (err instanceof TeamFullError) return reply.code(429).send({ error: "team-full", message: err.message });
        throw err;
      }
    },
  );

  app.delete<{ Params: { teamId: string; memberId: string }; Body: { token: string } }>(
    "/v1/teams/:teamId/members/:memberId",
    {
      schema: {
        params: teamParams,
        body: { type: "object", required: ["token"], additionalProperties: false, properties: { token } },
      },
    },
    async (req, reply) => {
      try {
        teams.remove(req.params.teamId, req.params.memberId, req.body.token);
        return { ok: true };
      } catch (err) {
        if (err instanceof TeamTokenError) return reply.code(403).send({ error: "not-yours", message: err.message });
        throw err;
      }
    },
  );

  // Push alerts for an iPhone signed on in the team: Apple's token for it, or
  // null to stop them. Kept with the member, deleted when it signs off, leaves
  // or the team ends.
  app.put<{ Params: { teamId: string; memberId: string }; Body: { token: string; push: string | null; at: number } }>(
    "/v1/teams/:teamId/members/:memberId/push",
    {
      schema: {
        params: teamParams,
        body: {
          type: "object",
          required: ["token", "push", "at"],
          additionalProperties: false,
          properties: {
            token,
            push: { type: ["string", "null"], pattern: "^[0-9a-f]{64,200}$" },
            at: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        teams.setPush(req.params.teamId, req.params.memberId, req.body.token, req.body.push, req.body.at);
        return { ok: true };
      } catch (err) {
        if (err instanceof NoSuchTeamError) return reply.code(404).send({ error: "no-team", message: err.message });
        if (err instanceof TeamTokenError) return reply.code(403).send({ error: "not-in-team", message: err.message });
        throw err;
      }
    },
  );

  // Changes the team's code, or removes someone: the team moves to a new ID
  // with the members listed. Only for the phone that started it. Both codes
  // are sealed on that phone; the server passes them on and can't read them.
  const moveLimiter = perMinute > 0 ? new RateLimiter(Math.min(MOVES_PER_MINUTE, perMinute)) : undefined;
  app.post<{
    Params: { teamId: string };
    Body: { memberId: string; token: string; to: string; keep: string[]; sealedCode: string; before: string };
  }>(
    "/v1/teams/:teamId/move",
    {
      bodyLimit: 32_000,
      onRequest: async (req, reply) => {
        if (!moveLimiter || moveLimiter.allow(network(req.ip))) return;
        return reply
          .code(429)
          .header("retry-after", "60")
          .send({ error: "rate-limited", message: "Too many code changes. Try again in a minute." });
      },
      schema: {
        params: { type: "object", required: ["teamId"], properties: { teamId } },
        body: {
          type: "object",
          required: ["memberId", "token", "to", "keep", "sealedCode", "before"],
          additionalProperties: false,
          properties: {
            memberId: teamId,
            token,
            to: teamId,
            keep: { type: "array", maxItems: MAX_AWAY + 50, items: teamId },
            sealedCode: { type: "string", minLength: 1, maxLength: MAX_SEALED_CODE_CHARS },
            before: { type: "string", minLength: 1, maxLength: MAX_SEALED_CODE_CHARS },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const b = req.body;
        return teams.move(req.params.teamId, b, b.to, b.keep, b.sealedCode, b.before);
      } catch (err) {
        if (err instanceof NoSuchTeamError) return reply.code(404).send({ error: "no-team", message: err.message });
        if (err instanceof TeamTokenError) return reply.code(403).send({ error: "not-yours", message: err.message });
        if (err instanceof TooManyMovesError) return reply.code(409).send({ error: "too-many-changes", message: err.message });
        if (err instanceof TeamFullError) return reply.code(429).send({ error: "team-full", message: err.message });
        if (err instanceof TeamExistsError) return reply.code(409).send({ error: "code-taken", message: err.message });
        throw err;
      }
    },
  );

  // Waits until a message is posted or withdrawn in the team (an EMER, a
  // note), then answers with the team's version, or after 25 s with nothing
  // new. Each phone keeps one of these open, so an EMER reaches the team in
  // about a second instead of at the next 15-second check. Says nothing
  // about the messages themselves; the phone then loads the team as usual.
  app.get<{ Params: { teamId: string }; Querystring: { since?: number } }>(
    "/v1/teams/:teamId/wait",
    {
      schema: {
        params: { type: "object", required: ["teamId"], properties: { teamId } },
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: { since: { type: "integer", minimum: -1, maximum: 1_000_000_000 } },
        },
      },
    },
    async (req, reply) => {
      try {
        let stop: (() => void) | undefined;
        req.raw.on("close", () => stop?.());
        const version = await teams.waitForChange(
          req.params.teamId,
          req.query.since ?? -1,
          WAIT_MAX_MS,
          (s) => {
            stop = s;
          },
          { reader: teamReader(req.headers.authorization) },
        );
        if (version < 0) return reply.code(404).send({ error: "no-team", message: "This team has ended." });
        return { version };
      } catch (err) {
        if (err instanceof TeamTokenError) return reply.code(403).send({ error: "not-in-team", message: err.message });
        if (err instanceof NoSuchTeamError) return reply.code(404).send({ error: "no-team", message: err.message });
        throw err;
      }
    },
  );

  // Team messages: sealed on the sender's phone, so the server can't read
  // them; posted only by a member, withdrawn only by its sender, deleted
  // after at most 12 hours. Nothing about them is logged.
  app.post<{
    Params: { teamId: string };
    Body: { memberId: string; token: string; blob: string; keepMs?: number; requestId?: string; alert?: boolean };
  }>(
    "/v1/teams/:teamId/messages",
    {
      bodyLimit: MAX_MESSAGE_CHARS + 1000,
      schema: {
        params: { type: "object", required: ["teamId"], properties: { teamId } },
        body: {
          type: "object",
          required: ["memberId", "token", "blob"],
          additionalProperties: false,
          properties: {
            memberId: teamId,
            token,
            blob: { type: "string", minLength: 1, maxLength: MAX_MESSAGE_CHARS },
            keepMs: { type: "integer", minimum: 60_000, maximum: MESSAGE_MAX_MS },
            // Made on the phone per action (one EMER hold, one send); a retry reuses it.
            requestId: { type: "string", pattern: "^[A-Za-z0-9-]{8,64}$" },
            // An EMER: iPhones that asked are sent a push alert (push.ts).
            alert: { type: "boolean" },
          },
        },
      },
    },
    async (req, reply) => {
      try {
        const b = req.body;
        return teams.postMessage(req.params.teamId, b.memberId, b.token, b.blob, b.keepMs, b.requestId, b.alert === true);
      } catch (err) {
        if (err instanceof NoSuchTeamError) return reply.code(404).send({ error: "no-team", message: err.message });
        if (err instanceof TeamTokenError) return reply.code(403).send({ error: "not-in-team", message: err.message });
        throw err;
      }
    },
  );

  app.delete<{ Params: { teamId: string; messageId: string }; Body: { memberId: string; token: string } }>(
    "/v1/teams/:teamId/messages/:messageId",
    {
      schema: {
        params: {
          type: "object",
          required: ["teamId", "messageId"],
          properties: { teamId, messageId: { type: "string", pattern: "^[0-9a-f]{24}$" } },
        },
        body: {
          type: "object",
          required: ["memberId", "token"],
          additionalProperties: false,
          properties: { memberId: teamId, token },
        },
      },
    },
    async (req, reply) => {
      try {
        teams.deleteMessage(req.params.teamId, req.params.messageId, req.body.memberId, req.body.token);
        return { ok: true };
      } catch (err) {
        if (err instanceof NoSuchTeamError) return reply.code(404).send({ error: "no-team", message: err.message });
        if (err instanceof TeamTokenError) return reply.code(403).send({ error: "not-yours", message: err.message });
        throw err;
      }
    },
  );

  standingRoutes(app, standing, perMinute);

  return app;
}
