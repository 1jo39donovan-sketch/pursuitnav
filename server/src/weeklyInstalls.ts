// The weekly install email: a short plain-text summary of /stats for whoever
// runs BlueRoute, sent every Monday by the Weekly installs workflow
// (.github/workflows/weekly-installs.yml, DEPLOY.md section 6).
//
// It only reads the totals /stats already gives: no new data is kept or sent.
// Days and weeks are the server's: UTC days, weeks Monday to Sunday.
import type { DayStats, Stats } from "./usage.js";

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
/** Monday of the UTC week `now` is in, as yyyy-mm-dd. */
function mondayOf(now: number): string {
  const d = new Date(now);
  return isoDay(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - ((d.getUTCDay() + 6) % 7) * DAY_MS);
}

const fmt = (day: string, opts: Intl.DateTimeFormatOptions) =>
  new Date(ms(day)).toLocaleDateString("en-GB", { timeZone: "UTC", ...opts });
/** "Mon 21 Dec" */
const shortDay = (day: string) => fmt(day, { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
/** "21 December 2026" */
const longDay = (day: string) => fmt(day, { day: "numeric", month: "long", year: "numeric" });

/** "+17 (+13%)", "-3 (-4%)", "no change", or "+12 (none the week before)". */
export function change(now: number, before: number): string {
  const d = now - before;
  if (d === 0) return "no change";
  const sign = d > 0 ? "+" : "-";
  if (before === 0) return `${sign}${Math.abs(d)} (none the week before)`;
  return `${sign}${Math.abs(d)} (${sign}${Math.round((Math.abs(d) / before) * 100)}%)`;
}

type Day = Pick<DayStats, "day" | "installs" | "versions">;
interface VersionRow {
  version: string;
  /** Installs on this version each day, Monday to Sunday. */
  daily: number[];
  /** The daily counts added together: not unique installs, as one used on three days counts three times. */
  addedUp: number;
}

/** Every app version seen in the week, with its count for each day, biggest first. */
function versionRows(days: Day[]): VersionRow[] {
  const byVersion = new Map<string, number[]>();
  days.forEach((d, i) => {
    for (const [version, n] of Object.entries(d.versions)) {
      if (n <= 0) continue;
      const daily = byVersion.get(version) ?? days.map(() => 0);
      daily[i] = n;
      byVersion.set(version, daily);
    }
  });
  return [...byVersion]
    .map(([version, daily]) => ({ version, daily, addedUp: daily.reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.addedUp - a.addedUp || a.version.localeCompare(b.version));
}

/** One line per version: a column for each day, then the daily counts added up. */
function versionTable(rows: VersionRow[], days: Day[]): string[] {
  const name = (v: string) => (v === "unknown" ? "not reported" : v);
  const width = Math.max(12, ...rows.map((r) => name(r.version).length)) + 2;
  const line = (first: string, cells: (string | number)[], last: string | number) =>
    `  ${first.padEnd(width)}${cells.map((c) => String(c).padStart(5)).join("")}${String(last).padStart(10)}`;
  return [
    line("", days.map((d) => fmt(d.day, { weekday: "short" })), "Added up"),
    ...rows.map((r) => line(name(r.version), r.daily, r.addedUp)),
  ];
}

export interface Summary {
  subject: string;
  text: string;
}

/**
 * The summary of the last complete week (Monday to Sunday, UTC) before `now`,
 * and the week before it. Whenever in the week it runs, it reports the last
 * complete week, so a late run still reports the right one.
 */
export function weeklySummary(stats: Stats & { problems?: number }, now: number): Summary {
  const lastWeek = isoDay(ms(mondayOf(now)) - 7 * DAY_MS);
  const weekBefore = isoDay(ms(lastWeek) - 7 * DAY_MS);
  const weekly = (week: string) => stats.weeks.find((w) => w.week === week)?.installs ?? 0;
  const last = weekly(lastWeek);
  const before = weekly(weekBefore);

  const days: Day[] = Array.from({ length: 7 }, (_, i) => {
    const day = isoDay(ms(lastWeek) + i * DAY_MS);
    return stats.days.find((d) => d.day === day) ?? { day, installs: 0, versions: {} };
  });
  const sunday = days[6]!;
  const versions = versionRows(days);

  const pad = (s: string, n: number) => s.padEnd(n);
  const lines = [
    `BlueRoute installs, week of ${longDay(lastWeek)}`,
    "",
    "Unique installs",
    `  ${pad(`Last week (${shortDay(lastWeek).slice(4)} to ${shortDay(sunday.day).slice(4)}):`, 30)}${last}`,
    `  ${pad("The week before:", 30)}${before}`,
    `  ${pad("Change:", 30)}${change(last, before)}`,
    "",
    "Unique installs each day",
    ...days.map((d) => `  ${pad(shortDay(d.day), 14)}${d.installs}`),
    "",
    "Daily counts by app version (not unique installs)",
    ...(versions.length ? versionTable(versions, days) : ["  none"]),
    "",
    // Only how many: what they say stays on the server.
    ...(stats.problems === undefined ? [] : [`Problem reports waiting: ${stats.problems}`, ""]),
    "Notes",
    "  - Installs with \"Count my usage\" switched off in the app are not counted.",
    "  - Days run midnight to midnight UTC; weeks run Monday to Sunday. The weekly",
    "    total counts each install once, so it is less than the days added up.",
    "  - By app version, \"Added up\" is the seven daily counts added together: an",
    "    install used on three days counts three times, so it isn't unique installs.",
    "  - Not split by iPhone, Android and web: the server doesn't record that.",
    "",
    "Sent every Monday by the Weekly installs workflow (DEPLOY.md, section 6).",
  ];
  return { subject: `BlueRoute installs: ${last} last week, ${change(last, before)}`, text: lines.join("\r\n") + "\r\n" };
}

/** The whole email, ready for SMTP: headers, then the text. */
export function emailMessage(o: { from: string; to: string; summary: Summary; now: number }): string {
  for (const v of [o.from, o.to, o.summary.subject]) {
    if (/[\r\n]/.test(v)) throw new Error("A header value has a line break in it.");
  }
  return [
    `From: BlueRoute reports <${o.from}>`,
    `To: ${o.to}`,
    `Subject: ${o.summary.subject}`,
    `Date: ${new Date(o.now).toUTCString().replace("GMT", "+0000")}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    o.summary.text,
  ].join("\r\n");
}
