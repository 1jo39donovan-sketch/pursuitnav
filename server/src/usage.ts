// Privacy-first usage counts: how many installs use BlueRoute, and how much.
//
// Each app install sends a random ID (made on the phone, resettable there)
// and its version with every request. The server keeps:
//   - for today: a hash of each ID seen, salted with a salt made for today
//     only, and the app version, to count unique installs today;
//   - for this week: a hash of each ID seen, salted with a salt made for this
//     week only, to count unique installs this week. These hashes carry no
//     day, and today's carry no week link: the two can't be matched up;
//   - per day: plain counts (routes planned, navigation and pursuit sessions,
//     timeouts, errors, and the rest of METRICS);
//   - per day, apart from those: the same counts from phones whose crew agreed
//     to "Share my counts as evidence" (off unless switched on), and for this
//     week a hash of each such ID, to know how many phones they come from.
//     The law lets an app count its use without asking only to improve the
//     service (PECR, Schedule A1, paragraph 5), so only these, and what the
//     server counts by itself, may be shown to anyone else;
//   - per week, apart from all of those: how often each feature was used, which
//     search areas and map settings were in use, and which borough routes went
//     to, each with how many phones, and phones by iPhone, Android and website.
//     Every one of these has its own salt for the week, so a phone's hash
//     under Islington can't be matched to its hash under Camden, or to anything
//     else it did. A borough with fewer than 3 phones is never named, and once
//     the week is over it's only kept added together with the others like it;
//   - per week and per month: how many phones and browsers used it, and how many
//     came back. The phone works this out itself and says each once
//     (app/src/usage/regular.ts), so nothing here follows one from week to week;
//     a hash with its own salt, kept for the week, stops a repeat counting twice;
//   - in memory only: a hash of each ID heard from in the last 5 minutes and
//     when, to count how many are using it now. Never written to disk; the
//     salt is this run's own, so it can't be matched to today's or this week's.
// Once a day is over its unique total and version counts are saved, and that
// day's hashes and salt are deleted; the same for a week once it's over. A
// new salt each day (and week) means one install can't be linked from one
// day (or week) to the next. Nothing else is kept: nowhere finer than a borough, no
// addresses, no searches, no IP addresses, and no count next to the request
// it came from.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { BOROUGH_NAMES } from "./boroughs.js";
import { AREA_MIN_PHONES, EVIDENCE_MIN_PHONES } from "./pages.js";

/** What's counted per day. */
export const METRICS = [
  // Asked for by the app or website. Until 1 Jan 2027 this was "routes_planned", which also counted our own
  // checks of the server (check-server.sh: every few hours, and after each update), so those rows aren't read.
  "routes_asked",
  "navigation_sessions",
  "pursuit_sessions",
  "timeouts",
  "route_failures",
  "server_errors",
  // Full plans the server worked out, and how many had a quicker blue-light route.
  "app_compared",
  "app_blue_offered",
  // Of those: how long both routes should take, by our own estimates, in seconds. Not time saved: nobody timed a drive.
  "app_standard_s",
  "app_blue_s",
  // Push alerts for EMERs that Apple took, or didn't. Not that the phone showed them.
  "push_accepted",
  "push_failed",
  "app_opens",
  "screen_errors",
  "messages_sent",
  "locates_sent",
  "area_searches",
  "emers_sent",
  "emers_unsent",
  // EMERs that reached a colleague's phone, by how long after they were sent.
  "emer_in_10s",
  "emer_in_30s",
  "emer_in_60s",
  "emer_later",
  "problem_reports",
] as const;
export type Metric = (typeof METRICS)[number];

/** Events the app reports itself (the server can't see a session start). */
export const APP_EVENTS: Record<string, Metric> = {
  navigation: "navigation_sessions",
  pursuit: "pursuit_sessions",
  timeout: "timeouts",
  // A route asked for before the tap, then used: the server didn't count it then.
  plan: "routes_asked",
  open: "app_opens",
  screenError: "screen_errors",
  message: "messages_sent",
  locate: "locates_sent",
  areaSearch: "area_searches",
  emerSent: "emers_sent",
  emerUnsent: "emers_unsent",
  emerIn10s: "emer_in_10s",
  emerIn30s: "emer_in_30s",
  emerIn60s: "emer_in_60s",
  emerLater: "emer_later",
};

/** Things a crew can use, by the name the app reports them under. Listed on /usage even when nobody used them. */
export const FEATURES = {
  driveStandard: "Drive on the standard route",
  driveBlueLight: "Drive on the blue-light route",
  driveFollow: "Follow a colleague in",
  openExternal: "Open in Google Maps or Waze",
  pursuit: "Pursuit screen",
  findAddress: "Search: an address",
  findRoad: "Search: a road",
  findPlace: "Search: a place or building",
  pasteJob: "Search: a pasted job",
  nearest: "Nearest station, hospital or custody",
  favourite: "Route to a favourite",
  recent: "Route to a recent place",
  mapTap: "Tap a building or point on the map",
  mapHold: "Press and hold the map",
  whereAmI: "Where am I",
  saveFavourite: "Save a favourite",
  addPlace: "Add a missing place",
  addDoor: "Add a door number",
  blockNote: "Write a note on a place",
  teamStart: "Start a 12-hour team",
  teamJoin: "Join a 12-hour team",
  permanentStart: "Start a permanent team",
  permanentJoin: "Ask to join a permanent team",
  message: "Team message",
  locate: "Locate",
  areaSearch: "Area search",
  offlineMap: "Download the offline map",
} as const;

/** Features the app already reports as events: counted here from those. */
const EVENT_FEATURES = new Set(["pursuit", "message", "locate", "areaSearch"]);

/** Settings a phone can have on. */
export const SETTINGS = {
  policeOnMap: "Police stations on the map",
  transport: "Stations and lines on the map",
  blockNamesOnMap: "Block names on the map",
  services: "Emergency services on the map",
  satellite: "Satellite map",
  policeRoutes: "Blue-light routes",
  voice: "Spoken directions",
  largeText: "Large text",
  showPursuit: "Pursuit tab",
} as const;

export const PLATFORMS = { ios: "iPhone app", android: "Android app", web: "Website" } as const;

/** What a report can say was used, and the only names each part takes. */
export const USED_NAMES = {
  feature: new Set(Object.keys(FEATURES)),
  setting: new Set(Object.keys(SETTINGS)),
  platform: new Set(Object.keys(PLATFORMS)),
  // Where routes went, and the areas picked to search: boroughs and districts, never anything finer.
  route: BOROUGH_NAMES,
  filter: BOROUGH_NAMES,
} as const satisfies Record<string, ReadonlySet<string>>;
export type UsedKind = keyof typeof USED_NAMES;
const AREA_KINDS = ["route", "filter"] as const;

/** The name those boroughs are added together under. */
const FEW = "";

export interface Used {
  phones: number;
  times: number;
}
export interface UsedWeek {
  week: string;
  feature: Record<string, Used>;
  setting: Record<string, Used>;
  platform: Record<string, Used>;
  route: Record<string, Used>;
  filter: Record<string, Used>;
  /** Routes to boroughs with too few phones to name, all together. */
  otherRoutes: number;
}

/** How many phones or browsers used it in a week or month, and how many of those came back at least 16 hours later. */
export interface Visits {
  used: number;
  back: number;
}
export interface RegularPeriod {
  /** A week by its Monday (yyyy-mm-dd), or a month (yyyy-mm). */
  period: string;
  /** Before this was counted: not known. */
  known: boolean;
  app: Visits;
  web: Visits;
}

/** An install ID as the app makes it: 32 hex characters. */
export const INSTALL_ID = /^[0-9a-f]{32}$/;
/** Whether a request came from someone's app or website: every one says its version. Our server checks don't, and automatic test runs, and phones with counting switched off, say so. */
export const fromCrew = (version: unknown): boolean => typeof version === "string" && version !== "" && !version.endsWith("+test");
/** An app version, e.g. 1.0.0 or 1.2.0-beta.3. */
export const APP_VERSION = /^[0-9A-Za-z.+-]{1,32}$/;

/** An install counts as using BlueRoute now for this long after it was last heard from. The app checks in every 2 minutes. */
export const ACTIVE_MS = 5 * 60_000;

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Monday of the (UTC) week the day is in, as yyyy-mm-dd. */
function weekOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return isoDay(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY_MS);
}

export interface DayStats {
  day: string;
  installs: number;
  versions: Record<string, number>;
  counts: Record<Metric, number>;
}

export interface Stats {
  generatedAt: string;
  /** The first day routes were counted without our own checks in them. */
  routesSince: string;
  days: DayStats[];
  weeks: { week: string; installs: number }[];
}

export interface EvidenceWeek {
  week: string;
  /** Phones whose crew agreed to share their counts as evidence. */
  phones: number;
  /** Their counts, or null with too few phones (EVIDENCE_MIN_PHONES). */
  counts: Partial<Record<Metric, number>> | null;
}

export class UsageStore {
  private readonly db: DatabaseSync;
  /** Who's using it now: hash -> last heard from, oldest first. Memory only. */
  private readonly recent = new Map<string, number>();
  private readonly recentSalt = randomBytes(32);

  constructor(
    file = ":memory:",
    private readonly now = () => Date.now(),
  ) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS salts (period TEXT NOT NULL, kind TEXT NOT NULL, salt TEXT NOT NULL,
                                        PRIMARY KEY (period, kind));
      CREATE TABLE IF NOT EXISTS seen_day (day TEXT NOT NULL, id TEXT NOT NULL, version TEXT NOT NULL,
                                           PRIMARY KEY (day, id));
      CREATE TABLE IF NOT EXISTS seen_week (week TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (week, id));
      CREATE TABLE IF NOT EXISTS counts (day TEXT NOT NULL, metric TEXT NOT NULL, n INTEGER NOT NULL,
                                         PRIMARY KEY (day, metric));
      CREATE TABLE IF NOT EXISTS uniques (period TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL,
                                          PRIMARY KEY (period, kind));
      CREATE TABLE IF NOT EXISTS versions (day TEXT NOT NULL, version TEXT NOT NULL, n INTEGER NOT NULL,
                                           PRIMARY KEY (day, version));
      CREATE TABLE IF NOT EXISTS seen_evidence (week TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (week, id));
      CREATE TABLE IF NOT EXISTS evidence (week TEXT NOT NULL, metric TEXT NOT NULL, n INTEGER NOT NULL,
                                           PRIMARY KEY (week, metric));
      CREATE TABLE IF NOT EXISTS since (what TEXT PRIMARY KEY, day TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS used (week TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, n INTEGER NOT NULL,
                                       phones INTEGER, PRIMARY KEY (week, kind, name));
      CREATE TABLE IF NOT EXISTS regular (period TEXT NOT NULL, platform TEXT NOT NULL, uses INTEGER NOT NULL, n INTEGER NOT NULL,
                                          PRIMARY KEY (period, platform, uses));
      -- No row numbers: they'd show which hashes came in together, so from one phone.
      CREATE TABLE IF NOT EXISTS seen_used (week TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, id TEXT NOT NULL,
                                            PRIMARY KEY (week, kind, name, id)) WITHOUT ROWID;
    `);
    this.db.prepare("INSERT OR IGNORE INTO since (what, day) VALUES ('routes', ?)").run(isoDay(this.now()));
    this.db.prepare("INSERT OR IGNORE INTO since (what, day) VALUES ('regular', ?)").run(isoDay(this.now()));
  }

  /** The salt for one day, one week, or one thing used in a week, made the first time it's needed. It never leaves the server. */
  private salt(period: string, kind: "day" | "week" | "used"): string {
    const row = this.db.prepare("SELECT salt FROM salts WHERE period = ? AND kind = ?").get(period, kind) as
      | { salt: string }
      | undefined;
    if (row) return row.salt;
    const salt = randomBytes(32).toString("hex");
    this.db.prepare("INSERT INTO salts (period, kind, salt) VALUES (?, ?, ?)").run(period, kind, salt);
    return salt;
  }

  private hash(installId: string, period: string, kind: "day" | "week" | "used"): string {
    return createHash("sha256").update(this.salt(period, kind)).update(installId).digest("hex").slice(0, 32);
  }

  /** An install was active today. Ignores anything that isn't a well-formed ID. */
  seen(installId: string | undefined, version: string | undefined) {
    if (!installId || !INSTALL_ID.test(installId)) return;
    const nowHash = createHash("sha256").update(this.recentSalt).update(installId).digest("hex");
    // Taken out and put back, so the map stays in order of last heard from.
    this.recent.delete(nowHash);
    this.recent.set(nowHash, this.now());
    this.forgetIdle();
    const v = version && APP_VERSION.test(version) ? version : "unknown";
    const day = isoDay(this.now());
    const week = weekOf(day);
    this.db
      .prepare("INSERT INTO seen_day (day, id, version) VALUES (?, ?, ?) ON CONFLICT (day, id) DO UPDATE SET version = ?")
      .run(day, this.hash(installId, day, "day"), v, v);
    this.db
      .prepare("INSERT INTO seen_week (week, id) VALUES (?, ?) ON CONFLICT (week, id) DO NOTHING")
      .run(week, this.hash(installId, week, "week"));
  }

  /** Drops installs not heard from in the last 5 minutes. Run every minute too, so none outstay it. */
  forgetIdle() {
    const before = this.now() - ACTIVE_MS;
    for (const [hash, at] of this.recent) {
      if (at > before) break;
      this.recent.delete(hash);
    }
  }

  /** How many installs are using BlueRoute now. */
  activeNow(): number {
    this.forgetIdle();
    return this.recent.size;
  }

  add(metric: Metric, n = 1) {
    if (n <= 0) return;
    this.db
      .prepare("INSERT INTO counts (day, metric, n) VALUES (?, ?, ?) ON CONFLICT (day, metric) DO UPDATE SET n = n + ?")
      .run(isoDay(this.now()), metric, n, n);
  }

  /** Counts from a phone whose crew agreed to share them as evidence. Without a well-formed ID there's no phone to count: dropped. */
  addEvidence(installId: string | undefined, counts: Partial<Record<Metric, number>>) {
    if (!installId || !INSTALL_ID.test(installId)) return;
    const week = weekOf(isoDay(this.now()));
    this.db
      .prepare("INSERT INTO seen_evidence (week, id) VALUES (?, ?) ON CONFLICT (week, id) DO NOTHING")
      .run(week, this.hash(installId, week, "week"));
    for (const [metric, n] of Object.entries(counts)) {
      if (n <= 0) continue;
      this.db
        .prepare("INSERT INTO evidence (week, metric, n) VALUES (?, ?, ?) ON CONFLICT (week, metric) DO UPDATE SET n = n + ?")
        .run(week, metric, n, n);
    }
  }

  /** What one phone used, how many times. Without a well-formed ID, or under a name not on the list: dropped. */
  addUsed(installId: string | undefined, kind: UsedKind, counts: Record<string, number>) {
    if (!installId || !INSTALL_ID.test(installId)) return;
    const week = weekOf(isoDay(this.now()));
    for (const [name, n] of Object.entries(counts)) {
      if (!(n > 0) || !USED_NAMES[kind].has(name)) continue;
      this.db
        .prepare("INSERT INTO used (week, kind, name, n) VALUES (?, ?, ?, ?) ON CONFLICT (week, kind, name) DO UPDATE SET n = n + ?")
        .run(week, kind, name, n, n);
      this.db
        .prepare("INSERT INTO seen_used (week, kind, name, id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
        // Its own salt for each thing used, so nothing links the things one phone did.
        .run(week, kind, name, this.hash(installId, `${week}|${kind}|${name}`, "used"));
    }
  }

  /** The app's events that are features too (EMERs aren't: those are only ever a total). */
  addEventFeatures(installId: string | undefined, events: Record<string, number>) {
    this.addUsed(installId, "feature", Object.fromEntries(Object.entries(events).filter(([e]) => EVENT_FEATURES.has(e))));
  }

  /** A phone says it was used (1), or came back (2), in a week or month: this one, or one that ended yesterday. */
  addRegular(installId: string | undefined, platform: string, said: { period: string; uses: number }[]) {
    if (!installId || !INSTALL_ID.test(installId) || !USED_NAMES.platform.has(platform)) return;
    const today = isoDay(this.now());
    const open = new Set([today, isoDay(this.now() - DAY_MS)].flatMap((d) => [weekOf(d), d.slice(0, 7)]));
    const week = weekOf(today);
    for (const { period, uses } of said) {
      if (!open.has(period)) continue;
      const name = `${period}|${uses}`;
      // Sent again because our answer got lost: not counted again.
      const fresh = this.db
        .prepare("INSERT INTO seen_used (week, kind, name, id) VALUES (?, 'regular', ?, ?) ON CONFLICT DO NOTHING")
        .run(week, name, this.hash(installId, `${week}|regular|${name}`, "used"));
      if (!fresh.changes) continue;
      this.db
        .prepare("INSERT INTO regular (period, platform, uses, n) VALUES (?, ?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1")
        .run(period, platform, uses);
    }
  }

  /** How many used it and how many came back, in the last weeks or months, this one first. */
  regulars(by: "week" | "month", count: number): RegularPeriod[] {
    const today = isoDay(this.now());
    const { day: since } = this.db.prepare("SELECT day FROM since WHERE what = 'regular'").get() as { day: string };
    const first = by === "week" ? weekOf(since) : since.slice(0, 7);
    return Array.from({ length: count }, (_, i) => {
      const period =
        by === "week"
          ? weekOf(isoDay(this.now() - i * 7 * DAY_MS))
          : new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - i, 1)).toISOString().slice(0, 7);
      const out: RegularPeriod = { period, known: period >= first, app: { used: 0, back: 0 }, web: { used: 0, back: 0 } };
      const rows = this.db.prepare("SELECT platform, uses, n FROM regular WHERE period = ?").all(period) as { platform: string; uses: number; n: number }[];
      for (const r of rows) out[r.platform === "web" ? "web" : "app"][r.uses === 2 ? "back" : "used"] += r.n;
      return out;
    });
  }

  /** What was used in the last `weeks` weeks, this one first. Boroughs with too few phones aren't named. */
  used(weeks = 2): UsedWeek[] {
    this.rollup();
    const now = this.now();
    return Array.from({ length: weeks }, (_, i) => {
      const week = weekOf(isoDay(now - i * 7 * DAY_MS));
      const out: UsedWeek = { week, feature: {}, setting: {}, platform: {}, route: {}, filter: {}, otherRoutes: 0 };
      const rows = this.db
        .prepare(
          `SELECT kind, name, n, COALESCE(phones, (SELECT COUNT(*) FROM seen_used s
             WHERE s.week = used.week AND s.kind = used.kind AND s.name = used.name)) AS phones
           FROM used WHERE week = ? ORDER BY phones DESC, n DESC, name`,
        )
        .all(week) as { kind: UsedKind; name: string; n: number; phones: number }[];
      for (const { kind, name, n, phones } of rows) {
        const area = (AREA_KINDS as readonly string[]).includes(kind);
        if (area && (name === FEW || phones < AREA_MIN_PHONES)) {
          if (kind === "route") out.otherRoutes += n;
        } else out[kind][name] = { phones, times: n };
      }
      return out;
    });
  }

  /** For weeks that are over: keeps how many phones used each thing, adds boroughs with too few together, and drops the hashes. */
  private rollupUsed(thisWeek: string) {
    this.db.exec("BEGIN");
    this.db
      .prepare(
        `UPDATE used SET phones = (SELECT COUNT(*) FROM seen_used s
           WHERE s.week = used.week AND s.kind = used.kind AND s.name = used.name)
         WHERE week < ? AND phones IS NULL`,
      )
      .run(thisWeek);
    for (const kind of AREA_KINDS) {
      const few = "week < ? AND kind = ? AND name <> ? AND phones < ?";
      const sums = this.db
        .prepare(`SELECT week, SUM(n) AS n FROM used WHERE ${few} GROUP BY week`)
        .all(thisWeek, kind, FEW, AREA_MIN_PHONES) as { week: string; n: number }[];
      this.db.prepare(`DELETE FROM used WHERE ${few}`).run(thisWeek, kind, FEW, AREA_MIN_PHONES);
      for (const { week, n } of sums) {
        this.db.prepare("INSERT INTO used (week, kind, name, n, phones) VALUES (?, ?, ?, ?, 0)").run(week, kind, FEW, n);
      }
    }
    this.db.prepare("DELETE FROM seen_used WHERE week < ?").run(thisWeek);
    this.db.exec("COMMIT");
  }

  /** The last `weeks` weeks of evidence, this one first. A week with too few phones gives only their number. */
  evidence(weeks = 5): EvidenceWeek[] {
    this.rollup();
    const now = this.now();
    return Array.from({ length: weeks }, (_, i) => {
      const week = weekOf(isoDay(now - i * 7 * DAY_MS));
      const kept = this.db.prepare("SELECT n FROM uniques WHERE period = ? AND kind = 'evidence'").get(week) as
        | { n: number }
        | undefined;
      const live = this.db.prepare("SELECT COUNT(*) AS n FROM seen_evidence WHERE week = ?").get(week) as { n: number };
      const phones = kept?.n ?? live.n;
      if (phones < EVIDENCE_MIN_PHONES) return { week, phones, counts: null };
      const rows = this.db.prepare("SELECT metric, n FROM evidence WHERE week = ?").all(week) as { metric: Metric; n: number }[];
      return { week, phones, counts: Object.fromEntries(rows.map((r) => [r.metric, r.n])) };
    });
  }

  /**
   * For every day and week that's over: saves its unique-install total (and,
   * for a day, the count per app version), then deletes its hashes and its
   * salt. Run hourly and before /stats; safe to run any time.
   */
  rollup() {
    const today = isoDay(this.now());
    const thisWeek = weekOf(today);
    const days = this.db.prepare("SELECT DISTINCT day FROM seen_day WHERE day < ?").all(today) as { day: string }[];
    for (const { day } of days) {
      this.db.exec("BEGIN");
      const versions = this.db
        .prepare("SELECT version, COUNT(*) AS n FROM seen_day WHERE day = ? GROUP BY version")
        .all(day) as { version: string; n: number }[];
      const total = versions.reduce((a, r) => a + r.n, 0);
      this.db
        .prepare("INSERT INTO uniques (period, kind, n) VALUES (?, 'day', ?) ON CONFLICT DO UPDATE SET n = excluded.n")
        .run(day, total);
      for (const r of versions) {
        this.db
          .prepare("INSERT INTO versions (day, version, n) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET n = excluded.n")
          .run(day, r.version, r.n);
      }
      this.db.prepare("DELETE FROM seen_day WHERE day = ?").run(day);
      this.db.exec("COMMIT");
    }
    for (const [table, kind] of [["seen_week", "week"], ["seen_evidence", "evidence"]] as const) {
      const weeks = this.db.prepare(`SELECT week, COUNT(*) AS n FROM ${table} WHERE week < ? GROUP BY week`).all(
        thisWeek,
      ) as { week: string; n: number }[];
      for (const { week, n } of weeks) {
        this.db.exec("BEGIN");
        this.db
          .prepare("INSERT INTO uniques (period, kind, n) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET n = excluded.n")
          .run(week, kind, n);
        this.db.prepare(`DELETE FROM ${table} WHERE week = ?`).run(week);
        this.db.exec("COMMIT");
      }
    }
    this.rollupUsed(thisWeek);
    // Salts of days and weeks that are over go too (including any that saw no installs).
    this.db
      .prepare("DELETE FROM salts WHERE (kind = 'day' AND period < ?) OR (kind IN ('week', 'used') AND period < ?)")
      .run(today, thisWeek);
  }

  /** The first day anything was counted, or null. */
  firstDay(): string | null {
    const { day } = this.db
      .prepare(
        `SELECT MIN(day) AS day FROM (SELECT MIN(day) AS day FROM counts UNION ALL SELECT MIN(day) FROM seen_day
           UNION ALL SELECT MIN(period) FROM uniques WHERE kind = 'day')`,
      )
      .get() as { day: string | null };
    return day;
  }

  /** Counts for the last `days` days (today included), newest first, and the weeks they fall in. */
  stats(days = 30): Stats {
    this.rollup();
    const now = this.now();
    const today = isoDay(now);
    const out: DayStats[] = [];
    for (let i = 0; i < days; i++) {
      const day = isoDay(now - i * DAY_MS);
      const versions: Record<string, number> = {};
      const rows =
        day === today
          ? (this.db.prepare("SELECT version, COUNT(*) AS n FROM seen_day WHERE day = ? GROUP BY version").all(day) as {
              version: string;
              n: number;
            }[])
          : (this.db.prepare("SELECT version, n FROM versions WHERE day = ?").all(day) as {
              version: string;
              n: number;
            }[]);
      for (const r of rows) versions[r.version] = r.n;
      const counts = Object.fromEntries(METRICS.map((m) => [m, 0])) as Record<Metric, number>;
      for (const r of this.db.prepare("SELECT metric, n FROM counts WHERE day = ?").all(day) as {
        metric: Metric;
        n: number;
      }[]) {
        if (r.metric in counts) counts[r.metric] = r.n;
      }
      out.push({ day, installs: Object.values(versions).reduce((a, b) => a + b, 0), versions, counts });
    }
    const weeks = [...new Set(out.map((d) => weekOf(d.day)))].map((week) => {
      const kept = this.db.prepare("SELECT n FROM uniques WHERE period = ? AND kind = 'week'").get(week) as
        | { n: number }
        | undefined;
      const live = this.db.prepare("SELECT COUNT(*) AS n FROM seen_week WHERE week = ?").get(week) as { n: number };
      return { week, installs: kept?.n ?? live.n };
    });
    const { day: routesSince } = this.db.prepare("SELECT day FROM since WHERE what = 'routes'").get() as { day: string };
    return { generatedAt: new Date(now).toISOString(), routesSince, days: out, weeks };
  }

  /** Only for tests: the hashes and salts held. */
  held(): { dayHashes: number; weekHashes: number; salts: number; recent: number } {
    const n = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n;
    return {
      dayHashes: n("SELECT COUNT(*) AS n FROM seen_day"),
      weekHashes: n("SELECT COUNT(*) AS n FROM seen_week"),
      salts: n("SELECT COUNT(*) AS n FROM salts"),
      recent: this.recent.size,
    };
  }

  /** Only for tests: every hash held of what was used. */
  usedHashes(): string[] {
    return (this.db.prepare("SELECT id FROM seen_used").all() as { id: string }[]).map((r) => r.id);
  }

  /** Only for tests: the stored day hashes. */
  dayHashes(): string[] {
    return (this.db.prepare("SELECT id FROM seen_day").all() as { id: string }[]).map((r) => r.id);
  }

  close() {
    this.db.close();
  }
}
