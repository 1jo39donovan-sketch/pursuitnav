// Server settings, from the environment with sensible defaults.

export interface ServerConfig {
  port: number;
  host: string;
  valhallaUrl: string;
  /** Requests outside this box are refused: [west, south, east, north]. */
  bounds: [number, number, number, number];
  /** The police route is offered only if it saves at least this many seconds… */
  minSavingSeconds: number;
  /** …and at least this fraction of the standard route's time. */
  minSavingFraction: number;
  /** Most Valhalla calls one request may spend finding restrictions. */
  restrictionCheckBudget: number;
  /** OS Places API key (paid, Premium only): optional, adds flats and named buildings. */
  osPlacesKey: string | undefined;
  /** OS Names API key (free, OS OpenData): postcodes, roads and places. */
  osNamesKey?: string;
  /** Our own Nominatim (OpenStreetMap house numbers), e.g. http://nominatim:8080. Off without it. */
  nominatimUrl?: string;
  /** Gzipped places file written by places/extract_places.py. */
  placesFile: string;
  /** Gzipped named-roads file written by places/extract_roads.py. */
  roadsFile?: string;
  /** Tube, Overground, DLR and tram lines with their colours (extract_lines.py). */
  linesFile?: string;
  /** Gzipped entrances file written by places/extract_entrances.py. */
  entrancesFile?: string;
  /** The offline map for phones (scripts/offline-map.sh): manifest.json and its files. */
  offlineMapDir?: string;
  /** Shown on the privacy and support pages; without it they point at GitHub issues. */
  contactEmail?: string;
  /** Avoid TfL's live full road closures (default on; TFL_CLOSURES=0 turns it off). */
  tflClosures?: boolean;
  /** TfL API key: without one the feed still works but may be throttled. */
  tflAppKey?: string;
  /** National Highways' Road and Lane Closures key: closures on motorways and major A-roads (Kent, Essex and London's). */
  highwaysKey?: string;
  /**
   * Accept opt-in learning uploads (LEARNING=1). Off until the privacy steps in
   * docs/ROADMAP.md are done; the app only offers the switch when it's on.
   */
  learning?: boolean;
  /** Where learned totals and learned speeds are kept. */
  learnedDir?: string;
  /** OS Maps API key for the OS road map (OpenData zooms only); defaults to the OS Names key. */
  osMapsKey?: string;
  /** The Satellite map style (on unless IMAGERY=0). */
  imagery?: boolean;
  /** ArcGIS Location Platform key for the satellite photos; without one, Esri's public service. */
  imageryKey?: string;
  /** SQLite file for usage counts (daily totals, hashed install IDs for 30 days). */
  usageDb?: string;
  /** SQLite file for problem reports from the app (problems.ts): off without it, or without a statsToken to read them with. */
  problemsDb?: string;
  /** Where live teams are saved, so a deploy or restart doesn't lose them (sealed blobs only). */
  teamsFile?: string;
  /** Where permanent teams are saved: who's in them (random IDs) and sealed data, for as long as they're used. */
  standingFile?: string;
  /** SQLite file for the door numbers permanent teams add, sealed (doors.ts). */
  doorsDb?: string;
  /** Push alerts to iPhones (push.ts): off unless the key, its ID and the Apple team ID are all set. */
  apns?: { key: string; keyId: string; teamId: string; topic: string };
  /** Bearer token for GET /stats; the endpoint is off without one. */
  statsToken?: string;
  /** The code version running (a commit, set by scripts/update.sh), shown by GET /health. */
  version?: string;
  /**
   * Web pages allowed to call the API from a browser (the web app). The
   * phone apps send no Origin, so this doesn't touch them. Default: ours.
   */
  corsOrigins?: string[];
  /** Requests a minute from one address before 429; 0 turns the limit off. */
  rateLimitPerMinute?: number;
}

// Greater London, Kent and Essex with a margin, matching the app's region config.
const DEFAULT_BOUNDS: ServerConfig["bounds"] = [-0.8, 50.8, 1.6, 52.2];

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number, got "${raw}"`);
  return value;
}

/** Apple's push settings, or undefined (no push alerts) if any is missing. */
function apns(): ServerConfig["apns"] {
  const { APNS_KEY: key, APNS_KEY_ID: keyId, APNS_TEAM_ID: teamId, APNS_TOPIC } = process.env;
  return key && keyId && teamId ? { key, keyId, teamId, topic: APNS_TOPIC || "com.blueroute.patrol" } : undefined;
}

export function loadConfig(): ServerConfig {
  const bounds = process.env.REGION_BOUNDS
    ? (process.env.REGION_BOUNDS.split(",").map(Number) as ServerConfig["bounds"])
    : DEFAULT_BOUNDS;
  if (bounds.length !== 4 || bounds.some((n) => !Number.isFinite(n))) {
    throw new Error("REGION_BOUNDS must be west,south,east,north");
  }
  return {
    port: num("PORT", 3000),
    host: process.env.HOST ?? "0.0.0.0",
    valhallaUrl: process.env.VALHALLA_URL ?? "http://localhost:8002",
    bounds,
    minSavingSeconds: num("MIN_SAVING_SECONDS", 30),
    minSavingFraction: num("MIN_SAVING_FRACTION", 0.05),
    restrictionCheckBudget: num("RESTRICTION_CHECK_BUDGET", 150),
    osPlacesKey: process.env.OS_PLACES_KEY || undefined,
    osNamesKey: process.env.OS_NAMES_KEY || undefined,
    // The same OS Data Hub project key works once OS Maps API is added to the project.
    osMapsKey: process.env.OS_MAPS_KEY || process.env.OS_NAMES_KEY || undefined,
    imagery: process.env.IMAGERY !== "0",
    imageryKey: process.env.IMAGERY_KEY || undefined,
    nominatimUrl: process.env.NOMINATIM_URL || undefined,
    placesFile: process.env.PLACES_FILE ?? "/data/places/places.txt.gz",
    roadsFile: process.env.ROADS_FILE ?? "/data/places/roads.txt.gz",
    linesFile: process.env.LINES_FILE ?? "/data/places/lines.txt.gz",
    entrancesFile: process.env.ENTRANCES_FILE ?? "/data/places/entrances.txt.gz",
    offlineMapDir: process.env.OFFLINE_MAP_DIR ?? "/data/places/offline",
    contactEmail: process.env.CONTACT_EMAIL || undefined,
    tflClosures: process.env.TFL_CLOSURES !== "0",
    tflAppKey: process.env.TFL_APP_KEY || undefined,
    highwaysKey: process.env.NATIONAL_HIGHWAYS_KEY || undefined,
    learning: process.env.LEARNING === "1",
    learnedDir: process.env.LEARNED_DIR ?? "/data/learned",
    usageDb: process.env.USAGE_DB ?? "/data/usage/usage.sqlite",
    problemsDb: process.env.PROBLEMS_DB ?? "/data/usage/problems.sqlite",
    teamsFile: process.env.TEAMS_FILE ?? "/data/teams/teams.json",
    standingFile: process.env.STANDING_FILE ?? "/data/teams/standing.json",
    doorsDb: process.env.DOORS_DB ?? "/data/teams/doors.sqlite",
    apns: apns(),
    statsToken: process.env.STATS_TOKEN || undefined,
    version: process.env.VERSION || undefined,
    corsOrigins: process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean) : undefined,
    rateLimitPerMinute: process.env.RATE_LIMIT_PER_MINUTE ? Number(process.env.RATE_LIMIT_PER_MINUTE) : undefined,
  };
}
