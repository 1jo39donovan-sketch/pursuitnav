// Everything /usage counts, from the first day, in one small text file (/usage/export)
// that explains itself: it's given to people or AI agents who can't see the
// page. Behind STATS_TOKEN like /usage, read from the same totals, so the
// same limits hold. Each file has the whole history, so the newest replaces the rest.
import { AREA_MIN_PHONES, EVIDENCE_MIN_PHONES } from "./pages.js";
import { FEATURES, METRICS, PLATFORMS, SETTINGS, type DayStats, type Metric, type Used, type UsageStore } from "./usage.js";

/** What each daily count is, and whether it may be shown to anyone outside Opsvale (README, "Usage data"). */
const MEANS: Record<Metric, { means: string; shared?: true; fromRoutes?: true }> = {
  routes_asked: { means: "routes worked out for a crew, driven or not", fromRoutes: true },
  navigation_sessions: { means: "drives: navigation started (demo drives count)" },
  pursuit_sessions: { means: "times the Pursuit screen was opened, not pursuits" },
  timeouts: { means: "requests from the app that got no answer in time" },
  app_opens: { means: "times the app or website was opened" },
  screen_errors: { means: "error screens shown" },
  messages_sent: { means: "team messages" },
  locates_sent: { means: "Locates" },
  area_searches: { means: "area searches" },
  emers_sent: { means: "EMERs (emergency alerts to the team) sent" },
  emers_unsent: { means: "EMERs that couldn't be sent" },
  emer_in_10s: { means: "EMERs reaching a colleague's phone within 10 s (once per phone reached)" },
  emer_in_30s: { means: "the same, in 10 to 30 s" },
  emer_in_60s: { means: "the same, in 30 to 60 s" },
  emer_later: { means: "the same, after 60 s" },
  problem_reports: { means: "problem reports received (what they say isn't in this file)" },
  app_compared: { means: "routes compared with a blue-light one", shared: true, fromRoutes: true },
  app_blue_offered: { means: "of those, how many had a quicker blue-light route", shared: true, fromRoutes: true },
  app_standard_s: { means: "for those quicker ones, the standard routes' estimated seconds, added up", shared: true, fromRoutes: true },
  app_blue_s: { means: "and the blue-light routes' estimated seconds, added up", shared: true, fromRoutes: true },
  route_failures: { means: "routes that couldn't be worked out", shared: true },
  server_errors: { means: "server errors", shared: true },
  push_accepted: { means: "EMER alerts Apple accepted (not proof a phone showed them)", shared: true },
  push_failed: { means: "EMER alerts Apple refused", shared: true },
};

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function usageExport(usage: UsageStore, now = Date.now()): string {
  const today = isoDay(now);
  const first = usage.firstDay() ?? today;
  const days = Math.round((Date.parse(today) - Date.parse(first)) / DAY_MS) + 1;
  const weeks = Math.ceil(days / 7) + 1;
  const months = (Number(today.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(today.slice(5, 7)) - Number(first.slice(5, 7)) + 1;
  const stats = usage.stats(days);
  const byDay = [...stats.days].reverse();
  const out: string[] = [];
  const add = (...lines: string[]) => out.push(...lines);

  /** A table of daily counts. Blank is 0, and a count that has never happened is named once instead of taking a column. */
  const daily = (shared: boolean, lead: { head: string; cell: (d: DayStats) => string | number }[]) => {
    const all = METRICS.filter((m) => Boolean(MEANS[m].shared) === shared);
    const some = all.filter((m) => byDay.some((d) => d.counts[m] > 0));
    for (const m of some) add(`- ${m}: ${MEANS[m].means}`);
    const never = all.filter((m) => !some.includes(m));
    if (never.length) add(`- 0 on every day so far: ${never.map((m) => `${m} (${MEANS[m].means})`).join("; ")}`);
    add("", ["day", ...lead.map((l) => l.head), ...some].join(","));
    for (const d of byDay) {
      const cells = some.map((m) => (MEANS[m].fromRoutes && d.day < stats.routesSince ? "?" : d.counts[m] || ""));
      const row = [...lead.map((l) => l.cell(d)), ...cells];
      if (row.some((c) => c !== "")) add([d.day, ...row].join(","));
    }
  };

  add(
    "# BlueRoute usage: full export",
    `Made ${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC. Covers ${first} to ${today}. Each export holds the whole history, so the newest one replaces the older ones.`,
    "",
    "## How to read this",
    "BlueRoute is a sat-nav for UK police crews, as a phone app and a website, made by OPSVALE LTD. These are anonymous totals: nobody can be picked out, and no count is a count of people.",
    "- OWN USE ONLY sections are for running and improving BlueRoute. Never show them, or figures worked out from them, to a police force, customer or anyone else outside Opsvale: the crews weren't asked.",
    "- CAN BE SHOWN sections may be shown outside Opsvale.",
    "- Blank means 0. ? means not known. A day or week with no row had nothing counted.",
    "- Days are UTC. Weeks run Monday to Sunday and are named by their Monday. Today, this week and this month are still filling up.",
    "- A device is one phone with the app or one browser with the website. A reinstall, a private window or a cleared browser counts as a new one, and someone using both the app and the website is two.",
    `- Routes and route comparisons start on ${stats.routesSince}: before that they were mixed with our own server checks. Device counts up to 2026-12-31 may include our own tests. Most other counts began on 2026-12-31, so a blank before then can mean it wasn't counted yet.`,
    '- Anyone who turned off "Count my usage" is left out.',
    "",
    "## Real users, estimated (OWN USE ONLY)",
    "The best guide to how many people use BlueRoute. Regular = used again at least 16 hours after first use in that month or week. All = used at all. The app and website are apart because they can be the same people: don't add them together.",
    "",
    "period,app_regular,app_all,website_regular,website_all",
  );
  for (const p of [...usage.regulars("month", months).reverse(), ...usage.regulars("week", weeks).reverse()]) {
    if (p.known) add([p.period, p.app.back, p.app.used, p.web.back, p.web.used].map((v) => v || "").join(","));
  }

  add("", "## Each day (OWN USE ONLY)", "- devices: different devices that day. Days can't be added up to get a week's devices", "- versions: devices on each app version");
  daily(false, [
    { head: "devices", cell: (d) => d.installs || "" },
    { head: "versions", cell: (d) => Object.entries(d.versions).map(([v, n]) => `${v}:${n}`).join(" ") },
  ]);

  add("", "## Devices each week (OWN USE ONLY)", "", "week,devices");
  for (const w of [...stats.weeks].reverse()) if (w.installs) add(`${w.week},${w.installs}`);

  const used = usage.used(weeks).reverse();
  const table = (title: string, note: string, kind: "platform" | "feature" | "setting" | "route" | "filter", names?: Record<string, string>) => {
    const rows = used.map((w) => ({ w, some: Object.entries(w[kind]) as [string, Used][] }));
    add("", `## ${title} (OWN USE ONLY)`, note);
    if (names) {
      const seen = new Set(rows.flatMap((r) => r.some.map(([name]) => name)));
      add(`- Names: ${Object.entries(names).filter(([k]) => seen.has(k)).map(([k, v]) => `${k} = ${v}`).join("; ") || "none used yet"}`);
      const unused = Object.entries(names).filter(([k]) => !seen.has(k)).map(([, v]) => v);
      if (unused.length) add(`- Never used so far: ${unused.join("; ")}`);
    }
    add("", "week,used");
    for (const { w, some } of rows) {
      const cells = some.map(([name, u]) => `${name} ${u.phones}${kind === "feature" || kind === "route" ? `/${u.times}` : ""}`);
      if (kind === "route" && w.otherRoutes) cells.push(`(boroughs with too few devices) ?/${w.otherRoutes}`);
      if (cells.length) add(`${w.week},${cells.join("; ")}`);
    }
  };
  table("iPhone, Android or website, each week", "- Devices of each kind.", "platform", PLATFORMS);
  table("Features used each week", "- Written as: name devices/times.", "feature", FEATURES);
  table("Settings switched on each week", "- Devices with each one on.", "setting", SETTINGS);
  const few = `A borough is named only in weeks with ${AREA_MIN_PHONES} devices or more.`;
  table("Boroughs routes went to, each week", `- Written as: borough devices/routes. ${few} EMERs are never counted by place.`, "route");
  table("Boroughs picked as search areas, each week", `- Devices with each one picked. ${few}`, "filter");

  add(
    "",
    "## Counted by the server (CAN BE SHOWN)",
    "- The two lots of seconds are BlueRoute's own estimates, and a blue-light route is offered only when it's quicker. So the difference is not time saved: never call it that.",
  );
  daily(true, []);

  add(
    "",
    "## Devices that agreed to share their counts, each week (CAN BE SHOWN)",
    `- Their counts show only in weeks with ${EVIDENCE_MIN_PHONES} devices or more. Otherwise ?.`,
  );
  const agreed = METRICS.filter((m) => !MEANS[m].shared && m !== "problem_reports" && m !== "routes_asked");
  add("", ["week", "devices", ...agreed].join(","));
  for (const w of usage.evidence(weeks).reverse()) {
    if (w.phones) add([w.week, w.phones, ...(w.counts ? agreed.map((m) => w.counts![m] || "") : ["?"])].join(","));
  }
  return `${out.join("\n")}\n`;
}

/** The name says who may see it: most of the file is for Opsvale only. */
export const exportFile = (now = Date.now()) => `blueroute-usage-${isoDay(now)}-opsvale-only.txt`;
