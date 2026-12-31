// "Make your own graph" (/usage/graph): what's measured, how it's grouped, how
// far back, then a picture or a spreadsheet of it. Behind STATS_TOKEN like
// /usage, and only ever what that page may show: it reads the same totals, so
// a borough with too few devices stays unnamed, and EMERs are never by borough
// or by device. Every graph and download says who may see it.
import { AREA_MIN_PHONES, escape, EVIDENCE_MIN_PHONES, page } from "./pages.js";
import { FEATURES, PLATFORMS, type Metric, type UsageStore } from "./usage.js";

const DAY_MS = 86_400_000;

/** Who may see it. Only what the server counts by itself, or people agreed to share, may leave Opsvale (README, "Usage data"). */
type Audience = "own" | "shared";
const AUDIENCE: Record<Audience, string> = {
  own: "For Opsvale only. Not to be shown to others.",
  shared: "Can be shown to others.",
};

const GROUPS = {
  day: "Day",
  week: "Week",
  month: "Month",
  platform: "iPhone, Android or website",
  feature: "Feature",
  borough: "Borough routes went to",
  area: "Search area picked",
} as const;
export type Group = keyof typeof GROUPS;
const IN_TITLE: Record<Group, string> = { day: "day", week: "week", month: "month", platform: "iPhone, Android and website", feature: "feature", borough: "borough", area: "search area" };
const DAILY = ["day", "week"] as const;
const TIME: readonly Group[] = [...DAILY, "month"];

interface Measure {
  label: string;
  by: readonly Group[];
  audience: Audience;
  /** Counted daily: these added together. */
  of?: Metric[];
  /** Only from devices that agreed to share, by week. */
  agreed?: Metric | "devices";
  /** Phones or browsers, by what they said of themselves: used it, or came back. */
  regular?: readonly ["app" | "web", "used" | "back"];
  /** Counted without our own server checks only from `routesSince`. */
  fromRoutes?: true;
}
const own = (label: string, of: Metric[]): Measure => ({ label, by: DAILY, audience: "own", of });
const shared = (label: string, of: Metric[]): Measure => ({ label, by: DAILY, audience: "shared", of });
const agreed = (label: string, of: Metric | "devices"): Measure => ({ label, by: ["week"], audience: "shared", agreed: of });

const visits = (label: string, who: "app" | "web", did: "used" | "back") =>
  ({ label, by: ["month", "week"], audience: "own", regular: [who, did] }) as const;

export const MEASURES = {
  regulars: visits("Regular app users (estimate)", "app", "back"),
  regularsWeb: visits("Regular website browsers", "web", "back"),
  appPhones: visits("Phones that used the app at all", "app", "used"),
  devices: { label: "Devices", by: ["day", "week", "platform", "feature", "borough", "area"], audience: "own" },
  routes: { label: "Routes", by: ["day", "week", "borough"], audience: "own", of: ["routes_asked"], fromRoutes: true },
  uses: { label: "Times used", by: ["feature"], audience: "own" },
  drives: own("Drives", ["navigation_sessions"]),
  pursuits: own("Pursuit screen opened", ["pursuit_sessions"]),
  emers: own("EMERs sent", ["emers_sent"]),
  emersUnsent: own("EMERs not sent", ["emers_unsent"]),
  emersFast: own("EMERs that arrived within 10 seconds", ["emer_in_10s"]),
  emersArrived: own("EMERs that arrived, any time", ["emer_in_10s", "emer_in_30s", "emer_in_60s", "emer_later"]),
  messages: own("Team messages", ["messages_sent"]),
  locates: own("Locates", ["locates_sent"]),
  searches: own("Area searches", ["area_searches"]),
  opens: own("App opened", ["app_opens"]),
  errors: own("Error screens", ["screen_errors"]),
  timeouts: own("Requests with no answer", ["timeouts"]),
  reports: own("Problem reports", ["problem_reports"]),
  compared: { ...shared("Routes compared with blue light", ["app_compared"]), fromRoutes: true },
  quicker: { ...shared("Quicker blue-light routes", ["app_blue_offered"]), fromRoutes: true },
  failed: shared("Failed routes", ["route_failures"]),
  serverErrors: shared("Server errors", ["server_errors"]),
  alerts: shared("EMER alerts Apple accepted", ["push_accepted"]),
  alertsRefused: shared("EMER alerts Apple refused", ["push_failed"]),
  agreedDevices: agreed("Devices that agreed to share", "devices"),
  agreedDrives: agreed("Drives, from devices that agreed", "navigation_sessions"),
  agreedEmers: agreed("EMERs sent, from devices that agreed", "emers_sent"),
} as const satisfies Record<string, Measure>;
export type MeasureName = keyof typeof MEASURES;

const SPANS: Record<"day" | "week" | "month" | "one", readonly number[]> = {
  day: [7, 14, 30, 90],
  week: [4, 12, 26],
  month: [3, 6, 12],
  // One week at a time: a device used in two weeks can't be told from two devices, so weeks aren't added up. 0 is this week.
  one: [0, 1, 2, 3],
};

export interface Choice {
  measure: MeasureName;
  by: Group;
  span: number;
}
const spansFor = (by: Group) => SPANS[by === "day" || by === "week" || by === "month" ? by : "one"];

/** What was asked for, or the nearest thing there is. */
export function choose(q: Record<string, unknown>): Choice {
  const measure = (typeof q.show === "string" && Object.hasOwn(MEASURES, q.show) ? q.show : "devices") as MeasureName;
  const allowed: readonly Group[] = MEASURES[measure].by;
  const by = allowed.find((g) => g === q.by) ?? allowed[0]!;
  const spans = spansFor(by);
  const span = spans.find((s) => String(s) === q.span) ?? (by === "day" ? 14 : by === "week" ? 12 : by === "month" ? 6 : 0);
  return { measure, by, span };
}

export interface Graph {
  choice: Choice;
  title: string;
  audience: Audience;
  note: string;
  /** null: not known, or too few devices to show. */
  rows: { label: string; short: string; value: number | null }[];
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const nice = (iso: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", year: "numeric" }) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" }).replace(",", "");
const shortDay = (iso: string) => nice(iso, { day: "numeric", month: "short" });

export function graph(usage: UsageStore, choice: Choice): Graph {
  const { measure, by, span } = choice;
  const m: Measure = MEASURES[measure];
  const notes: string[] = [];
  let rows: Graph["rows"];
  let when: string;
  if (m.regular && (by === "week" || by === "month")) {
    const [who, did] = m.regular;
    when = `last ${span} ${by}s`;
    notes.push(`The last one is this ${by}, still filling up.`);
    if (did === "back") notes.push(`Regular means used again at least 16 hours later in the same ${by}. A reinstall or cleared browser counts again.`);
    rows = usage
      .regulars(by, span)
      .map((p) => ({
        label: by === "week" ? `Week of ${nice(p.period)}` : nice(`${p.period}-01`, { month: "long", year: "numeric" }),
        short: by === "week" ? shortDay(p.period) : nice(`${p.period}-01`, { month: "short", year: "2-digit" }),
        value: p.known ? p[who][did] : null,
      }))
      .reverse();
  } else if (by === "day" || by === "week") {
    when = by === "day" ? `last ${span} days` : `last ${span} weeks`;
    notes.push(by === "day" ? "The last one is today, still filling up." : "Weeks run Monday to Sunday. The last one is this week, still filling up.");
    if (m.agreed) {
      notes.push(`A week shows only with ${EVIDENCE_MIN_PHONES} devices or more.`);
      rows = usage
        .evidence(span)
        .map((w) => ({
          label: `Week of ${nice(w.week)}`,
          short: shortDay(w.week),
          value: w.counts ? (m.agreed === "devices" ? w.phones : (w.counts[m.agreed!] ?? 0)) : null,
        }))
        .reverse();
    } else {
      const stats = usage.stats(by === "day" ? span : span * 7);
      const from = m.fromRoutes ? stats.routesSince : "";
      if (from) notes.push(`Counted from ${nice(from)}: before that our own server checks were mixed in.`);
      const total = (d: (typeof stats.days)[number]) => m.of!.reduce((a, metric) => a + d.counts[metric], 0);
      if (by === "day") {
        rows = [...stats.days]
          .reverse()
          .map((d) => ({ label: nice(d.day), short: shortDay(d.day), value: d.day < from ? null : m.of ? total(d) : d.installs }));
      } else {
        const weeks = stats.weeks.slice(0, span).reverse();
        rows = weeks.map(({ week, installs }) => {
          const end = isoDay(Date.parse(`${week}T00:00:00Z`) + 7 * DAY_MS);
          const days = stats.days.filter((d) => d.day >= week && d.day < end && d.day >= from);
          return {
            label: `Week of ${nice(week)}`,
            short: shortDay(week),
            value: !m.of ? installs : days.length ? days.reduce((a, d) => a + total(d), 0) : null,
          };
        });
      }
    }
  } else {
    const week = usage.used(span + 1)[span]!;
    when = span === 0 ? "this week so far" : `week of ${nice(week.week)}`;
    notes.push("Only devices with the update of 31 December 2026 or later report this.");
    const times = measure !== "devices";
    if (by === "platform" || by === "feature") {
      const names: Record<string, string> = by === "platform" ? PLATFORMS : FEATURES;
      rows = Object.entries(names).map(([key, label]) => {
        const u = week[by][key];
        return { label, short: label, value: (times ? u?.times : u?.phones) ?? 0 };
      });
    } else {
      notes.push(`A borough is named only with ${AREA_MIN_PHONES} devices or more.`);
      rows = Object.entries(week[by === "borough" ? "route" : "filter"]).map(([label, u]) => ({ label, short: label, value: times ? u.times : u.phones }));
      if (times && week.otherRoutes) rows.push({ label: "Boroughs with too few devices", short: "Others", value: week.otherRoutes });
    }
    rows.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  }
  if (measure === "devices" && by !== "platform") notes.push("A device is one phone with the app, or one browser with the website.");
  return { choice, title: `${m.label} by ${IN_TITLE[by]}, ${when}`, audience: m.audience, note: notes.join(" "), rows };
}

/** For Excel and Numbers. Who may see it is on every row, so it stays with whatever is copied out. */
export function graphCsv(g: Graph): string {
  const cell = (v: string | number) => `"${String(v).replaceAll('"', '""')}"`;
  const lines = [
    [GROUPS[g.choice.by], MEASURES[g.choice.measure].label, "Who may see it", "Note"],
    ...g.rows.map((r) => [r.label, r.value ?? "", AUDIENCE[g.audience], r.value === null ? "Not known, or too few devices to show" : ""]),
  ];
  // The mark at the start tells Excel it's UTF-8.
  return `\uFEFF${lines.map((l) => l.map(cell).join(",")).join("\r\n")}\r\n`;
}

/** File names say it too. */
export const graphFile = (g: Graph, now = Date.now()) =>
  `blueroute-${g.choice.measure}-by-${g.choice.by}-${isoDay(now)}-${g.audience === "own" ? "opsvale-only" : "can-be-shared"}`.toLowerCase();

const LIGHT = { back: "#ffffff", ink: "#16203a", soft: "#5a6680", rule: "#d9deea", bar: "#257de0", now: "#b97a00" };
const DARK = { back: "#151d30", ink: "#e6ebf5", soft: "#8a96ad", rule: "#232d45", bar: "#3987e5", now: "#f5b301" };

/** The next round number up, for the top of the scale. */
function roundUp(v: number): number {
  if (v <= 4) return 4;
  const ten = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 4, 5, 10].map((s) => s * ten).find((s) => s >= v)!;
}

/** The graph as a drawing. `download`: on white, with its title, notes and who may see it. */
export function graphSvg(g: Graph, download = false): string {
  const c = download ? LIGHT : DARK;
  const w = download ? 1200 : 400;
  const text = download ? 20 : 11;
  const out: string[] = [];
  const say = (x: number, y: number, s: string, o: { size?: number; fill?: string; anchor?: string; bold?: boolean } = {}) =>
    out.push(
      `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${o.size ?? text}" fill="${o.fill ?? c.soft}" text-anchor="${o.anchor ?? "start"}"` +
        `${o.bold ? ' font-weight="600"' : ""}>${escape(s)}</text>`,
    );
  const n = (v: number) => v.toLocaleString("en-GB");
  const side = download ? 48 : 0;
  let y = download ? 72 : 4;
  if (download) {
    say(side, y, `BlueRoute: ${g.title}`, { size: 32, fill: c.ink, bold: true });
    y += 40;
  }
  const max = Math.max(0, ...g.rows.map((r) => r.value ?? 0));
  if (TIME.includes(g.choice.by)) {
    const tall = download ? 440 : 190;
    const top = roundUp(max);
    const left = side + text * (0.7 * n(top).length + 0.8);
    const base = y + tall;
    const right = w - side - text * 1.6; // room for half the last date
    for (const part of [0, 0.5, 1]) {
      const at = base - part * (tall - text * 1.6);
      out.push(`<line x1="${left}" x2="${right}" y1="${at}" y2="${at}" stroke="${c.rule}"/>`);
      say(left - text * 0.6, at + text * 0.35, n(top * part), { anchor: "end" });
    }
    const slot = (right - left) / g.rows.length;
    const bar = Math.min(slot - (download ? 4 : 1.5), download ? 48 : 22);
    const busiest = g.rows.findIndex((r) => r.value === max);
    const every = Math.ceil(g.rows.length / Math.max(1, Math.floor((right - left) / (text * 4.2))));
    const last = g.rows.length - 1;
    g.rows.forEach((r, i) => {
      const mid = left + slot * (i + 0.5);
      const h = ((r.value ?? 0) / top) * (tall - text * 1.6);
      const round = Math.min(download ? 6 : 3, bar / 2, h);
      const said = `${r.label}: ${r.value === null ? "not known, or too few to show" : n(r.value)}`;
      out.push(`<g><title>${escape(said)}</title><rect x="${mid - slot / 2}" y="${y}" width="${slot}" height="${tall}" fill="transparent"/>`);
      if (h > 0) {
        out.push(
          `<path d="M${mid - bar / 2} ${base}V${base - h + round}q0 ${-round} ${round} ${-round}H${mid + bar / 2 - round}q${round} 0 ${round} ${round}V${base}Z" ` +
            `fill="${i === last ? c.now : c.bar}"/>`,
        );
      }
      out.push("</g>");
      // The busiest and the newest wear their number, unless they'd run into each other.
      if (r.value && (i === busiest || (i === last && (last - busiest) * slot > text * 3))) say(mid, base - h - text * 0.4, n(r.value), { fill: c.ink, anchor: "middle", bold: true });
      if (r.value === null && slot > text) say(mid, base - text * 0.4, "–", { anchor: "middle" });
      if ((last - i) % every === 0) say(mid, base + text * 1.5, r.short, { anchor: "middle" });
    });
    y = base + text * 2.4;
  } else {
    if (!g.rows.length) say(side, (y += text * 2), "Nothing to show for this week.");
    for (const r of g.rows) {
      y += text * 1.6;
      say(side, y, r.label, { fill: c.ink });
      y += text * 0.5;
      const long = ((r.value ?? 0) / Math.max(1, max)) * (w - side * 2 - text * 4);
      if (long > 0) out.push(`<rect x="${side}" y="${y}" width="${long.toFixed(1)}" height="${text * 0.8}" rx="${download ? 4 : 2}" fill="${c.bar}"/>`);
      say(side + long + text * 0.5, y + text * 0.75, n(r.value ?? 0), { fill: c.ink, bold: true });
      y += text * 1.1;
    }
    y += text;
  }
  if (download) {
    // Wrapped by hand: a drawing has no line breaks of its own.
    let l = "";
    const lines: string[] = [];
    for (const word of g.note.split(" ")) {
      if ((l + word).length > 100) {
        lines.push(l.trim());
        l = "";
      }
      l += `${word} `;
    }
    for (const s of [...lines, l.trim()]) say(side, (y += 28), s);
    say(side, (y += 36), AUDIENCE[g.audience], { fill: c.ink, bold: true });
    y += 40;
  }
  const h = Math.ceil(y);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"${download ? ` width="${w}" height="${h}"` : ""} role="img" aria-label="${escape(g.title)}" ` +
    `font-family="system-ui, -apple-system, 'Segoe UI', sans-serif">${download ? `<rect width="${w}" height="${h}" fill="${c.back}"/>` : ""}${out.join("")}</svg>`
  );
}

const link = (c: Choice, path = "/usage/graph") => `${path}?show=${c.measure}&amp;by=${c.by}&amp;span=${c.span}`;

export function graphPage(g: Graph): string {
  const { measure, by, span } = g.choice;
  const chip = (label: string, to: Choice, on: boolean) => `<a href="${link(to)}"${on ? ' aria-current="true"' : ""}>${escape(label)}</a>`;
  const pick = (name: MeasureName) => chip(MEASURES[name].label, choose({ show: name, by, span: String(span) }), name === measure);
  const names = Object.keys(MEASURES) as MeasureName[];
  const allowed: readonly Group[] = MEASURES[measure].by;
  const groups = (Object.keys(GROUPS) as Group[]).map((to) =>
    allowed.includes(to) ? chip(GROUPS[to], choose({ show: measure, by: to, span: String(span) }), to === by) : `<span>${GROUPS[to]}</span>`,
  );
  const spanName = (s: number) =>
    by === "day" ? `${s} days` : by === "week" ? `${s} weeks` : by === "month" ? `${s} months` : s === 0 ? "This week" : s === 1 ? "Last week" : `${s} weeks ago`;
  const off = measure.startsWith("emers")
    ? "EMERs are only ever a total, so they can’t be split by borough, feature or device."
    : "The ones in grey aren’t counted for this measure.";
  return page(
    "Make a graph",
    `<p><a href="/usage">‹ Usage</a></p>
<h2 id="graph">${escape(g.title)}</h2>
<div class="card">${graphSvg(g)}</div>
<p><b>${AUDIENCE[g.audience]}</b> <span class="muted">${escape(g.note)}</span></p>
<p class="chips"><a href="${link(g.choice, "/usage/graph.svg")}" download="${graphFile(g)}.svg" data-picture="${graphFile(g)}.png">Download picture</a><a href="${link(g.choice, "/usage/graph.csv")}" download="${graphFile(g)}.csv">Download spreadsheet</a></p>
<h2>1. What to measure</h2>
<div class="chips">${names.filter((x) => MEASURES[x].audience === "own").map(pick).join("")}</div>
<p class="muted">These can be shown to others:</p>
<div class="chips">${names.filter((x) => MEASURES[x].audience === "shared").map(pick).join("")}</div>
<h2>2. How to group it</h2>
<div class="chips">${groups.join("")}</div>
${allowed.length < Object.keys(GROUPS).length ? `<p class="muted">${off}</p>` : ""}
<h2>3. How far back</h2>
<div class="chips">${spansFor(by).map((s) => chip(spanName(s), { measure, by, span: s }, s === span)).join("")}</div>
<h2>The numbers</h2>
<table><thead><tr><th scope="col">${GROUPS[by]}</th><th scope="col">${MEASURES[measure].label}</th></tr></thead>
<tbody>${(TIME.includes(by) ? [...g.rows].reverse() : g.rows).map((r) => `<tr><th scope="row">${escape(r.label)}</th><td>${r.value === null ? "–" : r.value.toLocaleString("en-GB")}</td></tr>`).join("\n")}</tbody></table>
<script src="/usage/graph.js"></script>`,
    `
<meta name="robots" content="noindex">
<style>
  .chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0; }
  .chips a, .chips span { display: inline-flex; align-items: center; min-height: 40px; padding: 0 12px; border-radius: 10px; border: 1px solid #3a4766; font-size: 0.9rem; text-decoration: none; color: #e6ebf5; }
  .chips a[aria-current] { background: #f5b301; border-color: #f5b301; color: #0c1220; font-weight: 600; }
  .chips span { border-color: transparent; background: #111829; color: #6b7790; }
  .card { background: #151d30; border-radius: 12px; padding: 14px 16px; }
  .card svg { display: block; width: 100%; height: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 0.9rem; font-variant-numeric: tabular-nums; }
  th, td { padding: 6px 4px; text-align: right; border-bottom: 1px solid #232d45; }
  th:first-child { text-align: left; font-weight: 400; }
  thead th { color: #8a96ad; font-weight: 400; }
</style>`,
  );
}

/** The graph page's only script: turns the drawing into a PNG, which phones and Word take. Without it the link gives the drawing itself. */
export const GRAPH_JS = `for (const a of document.querySelectorAll("a[data-picture]")) {
  a.addEventListener("click", (e) => {
    e.preventDefault();
    const drawing = () => { location.href = a.href; };
    const img = new Image();
    img.onerror = drawing;
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth * 2;
      c.height = img.naturalHeight * 2;
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((png) => {
        if (!png) return drawing();
        const save = document.createElement("a");
        save.href = URL.createObjectURL(png);
        save.download = a.dataset.picture;
        save.click();
        setTimeout(() => URL.revokeObjectURL(save.href), 60000);
      }, "image/png");
    };
    img.src = a.href;
  });
}
`;
