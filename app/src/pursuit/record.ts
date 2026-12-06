// A pursuit record: from Start pursuit to End pursuit, every couple of
// seconds, the time, position, speed, speed limit, road, heading, borough
// and next junction, as the Pursuit screen showed them. An aide-memoire to
// help the officer write their statement afterwards, not evidence. Kept on
// the phone only, for 7 days, and shared only if the officer exports it
// (Josh, 6 Dec 2026). Pure, so it can be tested.

/** One moment of the pursuit, as the screen showed it. */
export interface PursuitPoint {
  /** ms since 1970. */
  t: number;
  lat: number;
  lng: number;
  /** GPS accuracy, metres (null if the phone didn't say). */
  acc: number | null;
  mph: number | null;
  /** The road's speed limit, mph, from the map (null if unknown). */
  limit: number | null;
  road: string | null;
  /** "N", "NE"…, as the Pursuit screen shows it, from the direction of travel. */
  heading: string | null;
  borough: string | null;
  junction: string | null;
}

export interface PursuitRecord {
  id: string;
  startedAt: number;
  /** Null while it's still recording (or the app closed before End pursuit). */
  endedAt: number | null;
  /** The officer's callsign then, if set. */
  callsign: string;
  points: PursuitPoint[];
}

/** A point at most this often, unless the road or limit changes. */
export const SAMPLE_MS = 2000;
/** Records are deleted 7 days after they started. */
export const KEEP_MS = 7 * 24 * 3600_000;
/** The longest record kept: 2 hours of points (a pursuit never runs this long; it stops a forgotten one growing). */
export const MAX_POINTS = 3600;

export const AIDE_MEMOIRE =
  "Aide-memoire to help you write your statement. It is not evidence. GPS and map data can be wrong by several metres, and speed limits can be missing or out of date: check them against what you saw. This record may be disclosable.";

export function newRecord(id: string, startedAt: number, callsign: string): PursuitRecord {
  return { id, startedAt, endedAt: null, callsign, points: [] };
}

/**
 * The record with this point added, when it's time for one: SAMPLE_MS since
 * the last, or at once when the road or limit changes. Otherwise the same
 * record (unchanged object), so a caller can tell nothing was added.
 */
export function addPoint(record: PursuitRecord, p: PursuitPoint): PursuitRecord {
  if (record.endedAt !== null || record.points.length >= MAX_POINTS) return record;
  const last = record.points.at(-1);
  if (last && p.t <= last.t) return record;
  const changed = !last || (p.road !== null && p.road !== last.road) || (p.limit !== null && p.limit !== last.limit);
  if (last && !changed && p.t - last.t < SAMPLE_MS) return record;
  return { ...record, points: [...record.points, p] };
}

export function endRecord(record: PursuitRecord, at: number): PursuitRecord {
  return record.endedAt === null ? { ...record, endedAt: at } : record;
}

export function expired(record: PursuitRecord, now: number): boolean {
  return now - record.startedAt >= KEEP_MS;
}

const metres = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
};

/** A stretch over the limit on one road: from the first point over it to the last. */
export interface OverLimit {
  from: number;
  to: number;
  road: string | null;
  limit: number;
  topMph: number;
}

export interface PursuitSummary {
  durationS: number;
  miles: number;
  topMph: number | null;
  /** Roads in the order driven, each once per visit. */
  roads: string[];
  overLimit: OverLimit[];
}

export function summarise(record: PursuitRecord): PursuitSummary {
  const pts = record.points;
  let m = 0;
  for (let i = 1; i < pts.length; i++) m += metres(pts[i - 1]!, pts[i]!);
  const end = record.endedAt ?? pts.at(-1)?.t ?? record.startedAt;
  const roads: string[] = [];
  for (const p of pts) if (p.road && roads.at(-1) !== p.road) roads.push(p.road);
  const overLimit: OverLimit[] = [];
  let cur: OverLimit | null = null;
  for (const p of pts) {
    const over = p.mph !== null && p.limit !== null && p.mph > p.limit;
    // A new stretch on each road, so each road's top speed is said against its own limit.
    if (over && cur && cur.limit === p.limit && cur.road === p.road) {
      cur.to = p.t;
      cur.topMph = Math.max(cur.topMph, p.mph!);
    } else if (over) {
      cur = { from: p.t, to: p.t, road: p.road, limit: p.limit!, topMph: p.mph! };
      overLimit.push(cur);
    } else cur = null;
  }
  const speeds = pts.map((p) => p.mph).filter((s): s is number => s !== null);
  return {
    durationS: Math.max(0, Math.round((end - record.startedAt) / 1000)),
    miles: m / 1609.344,
    topMph: speeds.length ? Math.max(...speeds) : null,
    roads,
    overLimit,
  };
}

/** 14:02:07, in the phone's own time (UK time on a UK phone). */
export function clock(t: number): string {
  const d = new Date(t);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
}

/** 6 Dec 2026. */
export function day(t: number): string {
  const d = new Date(t);
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** The Pursuit screen's headings ("NE") as said in a statement ("north-east"). */
const HEADING_WORDS: Record<string, string> = {
  N: "north",
  NE: "north-east",
  E: "east",
  SE: "south-east",
  S: "south",
  SW: "south-west",
  W: "west",
  NW: "north-west",
};

const speedText = (p: PursuitPoint) => `${p.mph ?? "—"} mph${p.limit !== null ? ` in a ${p.limit}` : ""}`;

/**
 * The moments worth a line in a statement: the start, each new road, each
 * change of limit, going over and back under the limit, a line every
 * minute in between, and the end.
 */
export function keyMoments(record: PursuitRecord): { t: number; text: string }[] {
  const pts = record.points;
  const out: { t: number; text: string }[] = [];
  let prev: PursuitPoint | null = null;
  let lastLine = -Infinity;
  for (const p of pts) {
    const where = [
      p.road ?? "Road unknown",
      p.heading ? `${HEADING_WORDS[p.heading] ?? p.heading.toLowerCase()}bound` : null,
    ]
      .filter(Boolean)
      .join(", ");
    const over = p.mph !== null && p.limit !== null && p.mph > p.limit;
    const wasOver = prev !== null && prev.mph !== null && prev.limit !== null && prev.mph > prev.limit;
    let why: string | null = null;
    if (!prev) why = "Start";
    else if (p.road && p.road !== prev.road) why = "Onto";
    else if (p.limit !== null && p.limit !== prev.limit) why = "Limit changes";
    // Going over (or back under) the limit is said even on a new road's line.
    if (prev && over && !wasOver) why = why ? `${why}, over the limit` : "Over the limit";
    else if (prev && !over && wasOver) why = why ? `${why}, back within the limit` : "Back within the limit";
    else if (why === null && p.t - lastLine >= 60_000) why = "";
    if (why !== null) {
      // The first fix can be a moment older than the tap: the start is the tap.
      const t = why === "Start" ? Math.max(p.t, record.startedAt) : p.t;
      const junction = p.junction ? `, approaching ${p.junction}` : "";
      out.push({ t, text: `${why ? why + ": " : ""}${where}, ${speedText(p)}${junction}` });
      lastLine = p.t;
    }
    prev = p;
  }
  const last = pts.at(-1);
  if (last && record.endedAt !== null) {
    out.push({
      t: record.endedAt,
      text: `End pursuit: ${last.road ?? "road unknown"}${last.borough ? `, ${last.borough}` : ""}`,
    });
  }
  return out;
}

const mins = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`);

/** The record as plain text, for the share sheet (email to a work address, notes). */
export function reportText(record: PursuitRecord, appVersion: string): string {
  const s = summarise(record);
  const lines = [
    `BlueRoute pursuit record${record.callsign ? `, ${record.callsign}` : ""}`,
    `${day(record.startedAt)}, ${clock(record.startedAt)} to ${record.endedAt !== null ? clock(record.endedAt) : "(not ended)"}`,
    "",
    AIDE_MEMOIRE,
    "",
    `Duration: ${mins(s.durationS)}. Distance: ${s.miles.toFixed(1)} miles. Top speed: ${s.topMph ?? "—"} mph.`,
    `Roads: ${s.roads.join(" → ") || "none recorded"}`,
  ];
  if (s.overLimit.length) {
    lines.push("", "Over the speed limit:");
    for (const o of s.overLimit) {
      lines.push(
        `  ${clock(o.from)}–${clock(o.to)}  ${o.road ?? "road unknown"}: up to ${o.topMph} mph in a ${o.limit}`,
      );
    }
  }
  lines.push("", "Timeline:");
  for (const m of keyMoments(record)) lines.push(`  ${clock(m.t)}  ${m.text}`);
  lines.push("", `Every point (${record.points.length}) is in the CSV file. BlueRoute ${appVersion}.`);
  return lines.join("\n");
}

const csvCell = (v: string | number | null) => {
  if (v === null) return "";
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Every point, for a spreadsheet. */
export function toCsv(record: PursuitRecord): string {
  const head = "time,latitude,longitude,accuracy_m,speed_mph,limit_mph,road,heading,borough,next_junction";
  const rows = record.points.map((p) =>
    [
      `${day(p.t)} ${clock(p.t)}`,
      p.lat.toFixed(6),
      p.lng.toFixed(6),
      p.acc === null ? null : Math.round(p.acc),
      p.mph,
      p.limit,
      p.road,
      p.heading,
      p.borough,
      p.junction,
    ]
      .map(csvCell)
      .join(","),
  );
  return [`# ${AIDE_MEMOIRE}`, head, ...rows].join("\n");
}
